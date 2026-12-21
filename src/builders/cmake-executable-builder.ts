import type { CMakeExecutableTarget } from "../types.js";
import { CMakeBuilder } from "./cmake-builder.js";

export class CMakeExecutableBuilder extends CMakeBuilder<CMakeExecutableTarget> {
  protected async postBuild(): Promise<void> {
    const outputPath = this.findExecutable();

    if (!outputPath) {
      throw new Error(`Could not find built executable for target: ${this.target.targetName}`);
    }

    this.logger.info(`[${this.target.name}] CMake executable built: ${outputPath}`);
  }

  private findExecutable(): string | undefined {
    const name = this.target.targetName + (process.platform === "win32" ? ".exe" : "");
    const type = this.getBuildType();
    return this.findOutput([name], ["", type, "bin", `bin/${type}`, "src", "app", "examples"]);
  }

  public getOutputInfo(): string | undefined {
    return this.findExecutable();
  }

  protected getBuilderName(): string {
    return `CMake-Executable/${this.getGenerator()}`;
  }
}
