// Builder for executable targets (CLI tools, binaries)
import { existsSync } from "fs";
import { join } from "path";
import type { ExecutableTarget } from "../types.js";
import { BaseBuilder } from "./base-builder.js";

export class ExecutableBuilder extends BaseBuilder<ExecutableTarget> {
  public async validate(): Promise<void> {
    if (!this.target.buildCommand) {
      throw new Error(`Target ${this.target.name}: buildCommand is required`);
    }

    if (!this.target.outputPath) {
      throw new Error(`Target ${this.target.name}: outputPath is required for executable targets`);
    }
  }

  protected async postBuild(): Promise<void> {
    const outputPath = join(this.projectRoot, this.target.outputPath);

    if (!existsSync(outputPath)) {
      throw new Error(`Expected output file not found: ${outputPath}`);
    }

    this.logger.info(`[${this.target.name}] Executable built: ${outputPath}`);
  }

  protected getBuilderName(): string {
    return "Executable";
  }

  public getOutputInfo(): string {
    return join(this.projectRoot, this.target.outputPath);
  }
}
