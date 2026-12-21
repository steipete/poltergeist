import { existsSync, readFileSync } from "fs";
import { glob } from "glob";
import { dirname, join, sep } from "path";
import type { Target } from "../types.js";
import { queryBuildSystem } from "./cmake-build-query.js";
import { parseCMakeFiles } from "./cmake-parser.js";
import { optimizeWatchPatterns } from "./cmake-patterns.js";
import type { CommandRunner } from "./command-runner.js";
import { ChildProcessRunner } from "./command-runner.js";

export interface CMakeTarget {
  name: string;
  type: "executable" | "static_library" | "shared_library" | "custom";
  outputPath?: string;
  dependencies: string[];
  sourceFiles: string[];
  includeDirectories: string[];
}

export interface CMakePreset {
  name: string;
  displayName?: string;
  generator?: string;
  binaryDir?: string;
  cacheVariables?: Record<string, string>;
}

export interface CMakeAnalysis {
  targets: CMakeTarget[];
  generator?: string;
  buildTypes: string[];
  presets?: CMakePreset[];
  sourceDirectories: string[];
  language: "cpp" | "c" | "mixed";
  buildDirectory?: string;
  errors?: CMakeProbeError[];
}

export interface CMakeProbeError {
  stage: "configure" | "query-targets" | "parse-cache" | "detect-build-dir";
  message: string;
  details?: string;
}

function sourcePattern(directory: string, extensions: string): string {
  const literal = directory
    .split(sep)
    .join("/")
    .replace(/[\\{}[\]*?()!]/g, "\\$&");
  return `${literal}/**/*.${extensions}`;
}

export class CMakeProjectAnalyzer {
  private projectRoot: string;
  private commandRunner: CommandRunner;
  private readonly parseCMake: typeof parseCMakeFiles;
  private readonly buildQuery: typeof queryBuildSystem;

  constructor(
    projectRoot: string,
    commandRunner: CommandRunner = new ChildProcessRunner(),
    deps: {
      parseCMakeFiles?: typeof parseCMakeFiles;
      queryBuildSystem?: typeof queryBuildSystem;
    } = {},
  ) {
    this.projectRoot = projectRoot;
    this.commandRunner = commandRunner;
    this.parseCMake = deps.parseCMakeFiles ?? parseCMakeFiles;
    this.buildQuery = deps.queryBuildSystem ?? queryBuildSystem;
  }

  async analyzeProject(options: { autoConfigure?: boolean } = {}): Promise<CMakeAnalysis> {
    const autoConfigure = options.autoConfigure ?? true;
    const hasCMakeLists = existsSync(join(this.projectRoot, "CMakeLists.txt"));
    if (!hasCMakeLists) {
      throw new Error("No CMakeLists.txt found in project root");
    }

    const parsedTargets = await this.parseCMake(this.projectRoot);

    let buildSystemTargets: CMakeTarget[] = [];
    let generator: string | undefined;
    let buildDirectory: string | undefined;
    const errors: CMakeProbeError[] = [];

    try {
      const buildInfo = await this.buildQuery(this.projectRoot, this.commandRunner, autoConfigure);
      buildSystemTargets = buildInfo.targets;
      generator = buildInfo.generator;
      buildDirectory = buildInfo.buildDirectory;
      errors.push(...(buildInfo.errors ?? []));
    } catch (error) {
      errors.push({
        stage: "query-targets",
        message: "Could not query build system; falling back to parsed targets",
        details: error instanceof Error ? error.message : String(error),
      });
    }

    const targets = this.mergeTargets(parsedTargets, buildSystemTargets);

    const sources = await glob("**/*.{c,cpp,cxx,cc,h,hpp,hxx}", {
      cwd: this.projectRoot,
      ignore: ["build/**", "_build/**", "out/**", "**/CMakeFiles/**"],
    });
    const language = this.detectLanguage(sources);
    const presets = this.parsePresets();
    const sourceDirectories = await this.findSourceDirectories(sources);
    return {
      targets,
      generator,
      buildTypes: ["Debug", "Release", "RelWithDebInfo", "MinSizeRel"],
      presets,
      sourceDirectories,
      language,
      buildDirectory,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  private mergeTargets(parsed: CMakeTarget[], buildSystem: CMakeTarget[]): CMakeTarget[] {
    const merged = new Map<string, CMakeTarget>();

    for (const target of parsed) {
      merged.set(target.name, target);
    }

    for (const target of buildSystem) {
      const existing = merged.get(target.name);
      if (existing) {
        merged.set(target.name, {
          ...existing,
          ...target,
          sourceFiles: target.sourceFiles.length > 0 ? target.sourceFiles : existing.sourceFiles,
        });
      } else {
        merged.set(target.name, target);
      }
    }

    return Array.from(merged.values());
  }

  private detectLanguage(sourceFiles: string[]): CMakeAnalysis["language"] {
    let hasC = false;
    let hasCpp = false;

    for (const file of sourceFiles) {
      if (file.match(/\.(c|h)$/i)) hasC = true;
      if (file.match(/\.(cpp|cxx|cc|hpp|hxx)$/i)) hasCpp = true;
      if (hasC && hasCpp) return "mixed";
    }

    return hasCpp ? "cpp" : "c";
  }

  private parsePresets(): CMakePreset[] {
    const presetsFile = join(this.projectRoot, "CMakePresets.json");
    if (!existsSync(presetsFile)) return [];

    try {
      const content = readFileSync(presetsFile, "utf-8");
      const json = JSON.parse(content);

      return (json.configurePresets || []).map((preset: Record<string, unknown>) => ({
        name: preset.name,
        displayName: preset.displayName,
        generator: preset.generator,
        binaryDir: preset.binaryDir,
        cacheVariables: preset.cacheVariables,
      }));
    } catch (error) {
      console.warn("Failed to parse CMakePresets.json:", error);
      return [];
    }
  }

  private async findSourceDirectories(sourceFiles: string[]): Promise<string[]> {
    const dirs = new Set(
      await glob("**/{src,source,lib,include,Sources}", {
        cwd: this.projectRoot,
        ignore: ["build/**", "_build/**", "out/**"],
      }),
    );

    sourceFiles.forEach((file) => {
      const dir = dirname(file);
      if (dir !== ".") dirs.add(dir);
    });

    return Array.from(dirs).sort();
  }

  generateWatchPatterns(analysis: CMakeAnalysis): string[] {
    const patterns: string[] = ["**/CMakeLists.txt", "cmake/**/*.cmake"];

    if (analysis.presets && analysis.presets.length > 0) {
      patterns.push("CMakePresets.json");
      patterns.push("CMakeUserPresets.json");
    }

    if (analysis.language === "cpp" || analysis.language === "mixed") {
      patterns.push("**/*.{cpp,cxx,cc,hpp,h,hxx}");
    }
    if (analysis.language === "c" || analysis.language === "mixed") {
      patterns.push("**/*.{c,h}");
    }

    const extensions =
      analysis.language === "c"
        ? "{c,h}"
        : analysis.language === "cpp"
          ? "{cpp,cxx,cc,hpp,h,hxx}"
          : "{c,cpp,cxx,cc,h,hpp,hxx}";
    for (const dir of analysis.sourceDirectories) patterns.push(sourcePattern(dir, extensions));

    return optimizeWatchPatterns(patterns);
  }

  generatePoltergeistTargets(analysis: CMakeAnalysis): Target[] {
    const settings = { generator: analysis.generator, buildType: "Debug", parallel: true } as const;
    return analysis.targets.map((target): Target => {
      const baseConfig = {
        name: target.name,
        watchPaths: this.generateTargetWatchPatterns(target, analysis),
        settlingDelay: 1000,
      };

      if (target.type === "executable") {
        return {
          ...baseConfig,
          type: "cmake-executable",
          targetName: target.name,
          outputPath: target.outputPath,
          ...settings,
        };
      } else if (target.type === "static_library" || target.type === "shared_library") {
        return {
          ...baseConfig,
          type: "cmake-library",
          targetName: target.name,
          libraryType: target.type === "shared_library" ? "shared" : "static",
          outputPath: target.outputPath,
          ...settings,
        };
      } else {
        return {
          ...baseConfig,
          type: "cmake-custom",
          targetName: target.name,
          ...settings,
        };
      }
    });
  }

  generateTargetWatchPatterns(target: CMakeTarget, analysis: CMakeAnalysis): string[] {
    const patterns: string[] = ["**/CMakeLists.txt"];

    const dirs = target.sourceFiles.length
      ? target.sourceFiles.map((file) => dirname(file)).filter((dir) => dir !== ".")
      : analysis.sourceDirectories;
    if (!target.sourceFiles.length) {
      patterns.push("cmake/**/*.cmake", "**/*.{c,cpp,cxx,cc,h,hpp,hxx}");
    }
    for (const dir of dirs) patterns.push(sourcePattern(dir, "{c,cpp,cxx,cc,h,hpp,hxx}"));
    return optimizeWatchPatterns(patterns);
  }
}
