import { type Dirent, existsSync } from "fs";
import { readdir, readFile } from "fs/promises";
import path, { join } from "path";
import type { PoltergeistConfig, ProjectType } from "../types.js";

interface XcodeProject {
  path: string;
  type: "xcodeproj" | "xcworkspace";
  scheme?: string;
}

export async function findXcodeProjects(rootPath: string, maxDepth = 2): Promise<XcodeProject[]> {
  const projects: XcodeProject[] = [];
  async function scan(dir: string, depth: number) {
    if (depth > maxDepth) return;
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      // An unreadable subtree should not hide projects in its siblings.
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = join(dir, entry.name);
      if (entry.name.endsWith(".xcworkspace")) {
        projects.push({ path: fullPath, type: "xcworkspace" });
      } else if (entry.name.endsWith(".xcodeproj")) {
        projects.push({
          path: fullPath,
          type: "xcodeproj",
          scheme: entry.name.replace(".xcodeproj", ""),
        });
      } else if (!entry.name.startsWith(".") && entry.name !== "node_modules") {
        await scan(fullPath, depth + 1);
      }
    }
  }

  await scan(rootPath, 0);
  return projects;
}

export function guessBundleId(projectName: string, projectPath: string): string {
  const cleanName = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/ios$/, "");

  const isIOS =
    projectName.toLowerCase().includes("ios") || projectPath.toLowerCase().includes("/ios/");

  if (projectPath.includes("vibetunnel")) {
    return projectPath.includes("ios")
      ? "sh.vibetunnel.vibetunnel.ios"
      : "sh.vibetunnel.vibetunnel";
  }

  return isIOS ? `com.example.${cleanName}.ios` : `com.example.${cleanName}`;
}

export interface DetectionSummary {
  name: string;
  type: string;
  reason: string;
}

export async function augmentConfigWithDetectedTargets(
  projectRoot: string,
  config: PoltergeistConfig,
  { allowAutoAdd }: { allowAutoAdd?: boolean } = {},
): Promise<DetectionSummary[]> {
  if (allowAutoAdd === false || config.targets.some((target) => target.enabled !== false))
    return [];
  let dirEntries: Dirent[];
  try {
    dirEntries = await readdir(projectRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const entryMap = new Map(dirEntries.map((entry) => [entry.name.toLowerCase(), entry]));

  const makefileEntry = entryMap.get("makefile");
  if (makefileEntry) {
    let namedTarget: string | undefined;
    try {
      const makefile = await readFile(join(projectRoot, makefileEntry.name), "utf-8");
      namedTarget = makefile.match(/^\s*TARGET\s*[:=]\s*([^\s]+)\s*$/m)?.[1];
    } catch {
      // Plain make still works without a readable target declaration.
    }
    const name = namedTarget ?? "app";
    config.targets.push({
      name,
      type: "executable",
      enabled: true,
      buildCommand: namedTarget ? `make ${name}` : "make",
      outputPath: `./${name}`,
      watchPaths: ["**/*.c", "**/*.h", "Makefile"],
    });
    return [{ name, type: "executable", reason: "makefile" }];
  }

  const hasGoMod = entryMap.has("go.mod");
  const hasRootGoFile = dirEntries.some(
    (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".go"),
  );

  if (hasGoMod || hasRootGoFile) {
    const goTargets: Array<{ name: string; packagePath: string }> = [];
    const cmdEntry = entryMap.get("cmd");

    if (cmdEntry?.isDirectory()) {
      const cmdDirPath = join(projectRoot, cmdEntry.name);
      try {
        const cmdDirEntries = await readdir(cmdDirPath, { withFileTypes: true });
        for (const subEntry of cmdDirEntries) {
          if (!subEntry.isDirectory()) continue;
          const mainFilePath = join(cmdDirPath, subEntry.name, "main.go");
          if (existsSync(mainFilePath)) {
            goTargets.push({
              name: subEntry.name,
              packagePath: `./cmd/${subEntry.name}`,
            });
          }
        }
      } catch {
        // Ignore read errors and fall back to root detection.
      }
    }

    if (goTargets.length === 0 && entryMap.has("main.go")) {
      goTargets.push({
        name: path.basename(projectRoot),
        packagePath: ".",
      });
    }

    if (goTargets.length > 0) {
      for (const target of goTargets) {
        config.targets.push({
          name: target.name,
          type: "executable",
          enabled: true,
          buildCommand: `mkdir -p ./dist/bin && go build -o ./dist/bin/${target.name} ${target.packagePath}`,
          outputPath: `./dist/bin/${target.name}`,
          watchPaths: ["**/*.go", "go.mod", "go.sum"],
        });
      }
      return goTargets.map(({ name }) => ({ name, type: "executable", reason: "go" }));
    }
  }

  const hasPythonIndicator =
    entryMap.has("pyproject.toml") || entryMap.has("requirements.txt") || entryMap.has("setup.py");
  const hasPythonDirectory = dirEntries.some(
    (entry) => entry.isDirectory() && ["tests", "src"].includes(entry.name.toLowerCase()),
  );
  const hasPythonFile = dirEntries.some(
    (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".py"),
  );

  if (hasPythonIndicator || hasPythonDirectory || hasPythonFile) {
    config.targets.push({
      name: "tests",
      type: "executable",
      enabled: true,
      buildCommand: "python3 -m unittest discover -s tests -p '*.py' -v > test-results.txt 2>&1",
      outputPath: "./test-results.txt",
      watchPaths: [
        "*.py",
        "src/**/*.py",
        "tests/**/*.py",
        "pyproject.toml",
        "requirements.txt",
        "setup.py",
      ],
    });
    return [{ name: "tests", type: "executable", reason: "python" }];
  }
  return [];
}

export function generateDefaultConfig(projectType: ProjectType): PoltergeistConfig {
  const baseConfig: PoltergeistConfig = {
    version: "1.0",
    projectType,
    targets: [],
  };

  switch (projectType) {
    case "node":
      baseConfig.targets.push({
        name: "dev",
        type: "executable",
        enabled: true,
        buildCommand: "pnpm run build",
        outputPath: "./dist/index.js",
        watchPaths: ["src/**/*.ts", "src/**/*.js", "package.json"],
      });
      break;
    case "rust":
      baseConfig.targets.push({
        name: "debug",
        type: "executable",
        enabled: true,
        buildCommand: "cargo build",
        outputPath: "./target/debug/app",
        watchPaths: ["src/**/*.rs", "Cargo.toml"],
      });
      break;
    case "python":
      baseConfig.targets.push({
        name: "test",
        type: "test",
        enabled: true,
        testCommand: "python -m pytest",
        watchPaths: ["**/*.py", "requirements.txt"],
      });
      break;
    case "swift":
      baseConfig.targets.push({
        name: "debug",
        type: "executable",
        enabled: true,
        buildCommand: "swift build",
        outputPath: ".build/debug/App",
        watchPaths: ["Sources/**/*.swift", "Package.swift"],
      });
      break;
  }

  return baseConfig;
}
