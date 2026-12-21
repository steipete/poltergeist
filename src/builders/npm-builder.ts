// Builder for NPM/Node.js/TypeScript projects
import { execSync } from "child_process";
import { existsSync } from "fs";
import { join } from "path";
import type { NPMTarget } from "../types.js";
import { BaseBuilder } from "./base-builder.js";

// A project may retain both Bun lock formats after an upgrade.
const lockfiles = [
  ["bun.lock", "bun", "Bun"],
  ["bun.lockb", "bun", "Bun"],
  ["pnpm-lock.yaml", "pnpm", "pnpm"],
  ["yarn.lock", "yarn", "Yarn"],
  ["package-lock.json", "npm", "npm"],
] as const;

export class NPMBuilder extends BaseBuilder<NPMTarget> {
  protected packageManager: "npm" | "yarn" | "pnpm" | "bun";
  protected buildScript: string;

  constructor(target: NPMTarget, projectRoot: string, logger: any, stateManager: any) {
    super(target, projectRoot, logger, stateManager);
    this.packageManager = this.detectPackageManager();
    this.buildScript = target.buildScript || "build";
    // Surface the resolved command to the BaseBuilder so it can stream logs.
    this.target.buildCommand = `${this.packageManager} run ${this.buildScript}`;
  }

  protected detectPackageManager(): "npm" | "yarn" | "pnpm" | "bun" {
    // If explicitly specified and not 'auto', use that
    if (this.target.packageManager && this.target.packageManager !== "auto") {
      return this.target.packageManager;
    }

    for (const [file, manager, label] of lockfiles) {
      if (existsSync(join(this.projectRoot, file))) {
        this.logger.info(`[${this.target.name}] Detected ${label} from ${file}`);
        return manager;
      }
    }
    this.logger.info(`[${this.target.name}] No lockfile found, defaulting to npm`);
    return "npm";
  }

  public async validate(): Promise<void> {
    // Check if package.json exists
    const packageJsonPath = join(this.projectRoot, "package.json");
    if (!existsSync(packageJsonPath)) {
      throw new Error(`Target ${this.target.name}: package.json not found in ${this.projectRoot}`);
    }

    // Check if package manager is available
    try {
      execSync(`${this.packageManager} --version`, { stdio: "ignore" });
    } catch {
      throw new Error(
        `Target ${this.target.name}: ${this.packageManager} is not installed. ` +
          `Install via: ${this.getInstallInstructions()}`,
      );
    }

    // outputPaths are optional; when provided we verify them after the build
  }

  private getInstallInstructions(): string {
    switch (this.packageManager) {
      case "bun":
        return "brew install oven-sh/bun/bun or curl -fsSL https://bun.sh/install | bash";
      case "pnpm":
        return "npm install -g pnpm or brew install pnpm";
      case "yarn":
        return "npm install -g yarn or brew install yarn";
      default:
        return "Download from https://nodejs.org or brew install node";
    }
  }

  protected async preBuild(changedFiles: string[]): Promise<void> {
    if (this.target.installOnChange === false) return;
    const changed = changedFiles.some(
      (file) => file.endsWith("package.json") || lockfiles.some(([name]) => file.endsWith(name)),
    );
    if (!changed) return;

    this.logger.info(`[${this.target.name}] Package files changed, running install...`);
    const command = `${this.packageManager} install`;
    this.logger.info(`[${this.target.name}] Running: ${command}`);
    try {
      execSync(command, {
        cwd: this.projectRoot,
        stdio: "inherit",
        env: { ...process.env, ...this.target.environment },
      });
      this.logger.info(`[${this.target.name}] Install completed`);
    } catch (error) {
      throw new Error(`Install failed: ${error}`);
    }
  }

  protected async postBuild(): Promise<void> {
    // Validate that all output paths exist
    if (this.target.outputPaths) {
      for (const outputPath of this.target.outputPaths) {
        const fullPath = join(this.projectRoot, outputPath);
        if (!existsSync(fullPath)) {
          throw new Error(`Expected output file not found: ${fullPath}`);
        }
        this.logger.info(`[${this.target.name}] Output verified: ${outputPath}`);
      }
    }
  }

  protected getBuilderName(): string {
    return `NPM-${this.packageManager}`;
  }

  public getOutputInfo(): string {
    // Return the first output path as primary output
    if (this.target.outputPaths && this.target.outputPaths.length > 0) {
      return join(this.projectRoot, this.target.outputPaths[0]);
    }
    return "";
  }
}
