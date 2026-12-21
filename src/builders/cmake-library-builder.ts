import type { CMakeLibraryTarget } from "../types.js";
import { CMakeBuilder } from "./cmake-builder.js";

export class CMakeLibraryBuilder extends CMakeBuilder<CMakeLibraryTarget> {
  protected async postBuild(): Promise<void> {
    const outputPath = this.findLibrary();

    if (!outputPath) {
      throw new Error(`Could not find built library for target: ${this.target.targetName}`);
    }

    this.logger.info(`[${this.target.name}] CMake library built: ${outputPath}`);
  }

  private findLibrary(): string | undefined {
    const { libraryType, targetName } = this.target;
    const isStatic = libraryType === "static";
    let names: string[];
    if (process.platform === "win32") {
      names = isStatic ? [`${targetName}.lib`] : [`${targetName}.dll`, `${targetName}.lib`];
    } else {
      const extensions = isStatic
        ? ["a"]
        : process.platform === "darwin"
          ? ["dylib", "so"]
          : ["so"];
      names = extensions.map((ext) => `lib${targetName}.${ext}`);
    }
    const type = this.getBuildType();
    return this.findOutput(names, ["", type, "lib", `lib/${type}`, "bin", `bin/${type}`, "src"]);
  }

  public getOutputInfo(): string | undefined {
    return this.findLibrary();
  }

  protected getBuilderName(): string {
    const libType = this.target.libraryType === "static" ? "Static" : "Shared";
    return `CMake-${libType}Library/${this.getGenerator()}`;
  }
}
