import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  augmentConfigWithDetectedTargets,
  findXcodeProjects,
  generateDefaultConfig,
  guessBundleId,
} from "../../src/cli/init-helpers.js";
import { type PoltergeistConfig, PoltergeistConfigSchema } from "../../src/types.js";
import { createTempProject } from "../helpers/temp-project.js";

it.each([
  ["node", "pnpm run build", "package.json"],
  ["rust", "cargo build", "Cargo.toml"],
  ["swift", "swift build", "Package.swift"],
  ["python", "python -m pytest", "requirements.txt"],
] as const)("generates a minimal %s config accepted by the schema", (project, command, watch) => {
  const config = generateDefaultConfig(project);
  expect(Object.keys(config).sort()).toEqual(["projectType", "targets", "version"]);
  const [target] = PoltergeistConfigSchema.parse(config).targets;
  expect(target.type === "test" ? target.testCommand : target.buildCommand).toBe(command);
  expect(target.watchPaths).toContain(watch);
  expect(config.targets[0]).not.toHaveProperty("debounceInterval");
  expect(config.targets[0]).not.toHaveProperty("settlingDelay");
});

it.each([
  ["My-App", "/proj/My-App.xcodeproj", "com.example.myapp"],
  ["MyApp iOS", "/proj/MyApp.xcodeproj", "com.example.myapp.ios"],
  ["MyApp", "/proj/ios/MyApp.xcodeproj", "com.example.myapp.ios"],
  ["VibeTunnel", "/vibetunnel/mac/App.xcodeproj", "sh.vibetunnel.vibetunnel"],
  ["VibeTunnel", "/vibetunnel/ios/App.xcodeproj", "sh.vibetunnel.vibetunnel.ios"],
])("derives a bundle ID for %s at %s", (name, file, expected) => {
  expect(guessBundleId(name, file)).toBe(expected);
});

describe("project discovery", () => {
  let root: string;
  let config: PoltergeistConfig;
  beforeEach(() => {
    root = createTempProject("poltergeist-init-");
    config = { version: "1.0", projectType: "mixed", targets: [] };
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("honors scan depth and skips hidden, dependency and nested workspace contents", async () => {
    for (const dir of [
      "Demo.xcworkspace/Example.xcodeproj",
      "ios/App.xcodeproj",
      "apps/mac/Desktop.xcodeproj",
      "examples/apps/mac/Deep.xcodeproj",
      "node_modules/Example.xcodeproj",
      ".cache/Example.xcodeproj",
    ])
      mkdirSync(join(root, dir), { recursive: true });
    const workspace = { path: join(root, "Demo.xcworkspace"), type: "xcworkspace" };
    expect(await findXcodeProjects(root, 0)).toEqual([workspace]);
    const results = await findXcodeProjects(root);
    expect(results).toHaveLength(3);
    expect(results).toEqual(
      expect.arrayContaining([
        workspace,
        { path: join(root, "ios/App.xcodeproj"), type: "xcodeproj", scheme: "App" },
        { path: join(root, "apps/mac/Desktop.xcodeproj"), type: "xcodeproj", scheme: "Desktop" },
      ]),
    );
  });

  it.each([
    ["TARGET=demo", "demo", "make demo"],
    ["all:", "app", "make"],
  ])("reads Makefile defaults from %s", async (source, name, command) => {
    writeFileSync(join(root, "Makefile"), source);
    expect(await augmentConfigWithDetectedTargets(root, config)).toEqual([
      { name, type: "executable", reason: "makefile" },
    ]);
    expect(config.targets).toMatchObject([
      { name, buildCommand: command, outputPath: `./${name}`, enabled: true },
    ]);
  });

  it("skips detection when disabled or an enabled target exists", async () => {
    writeFileSync(join(root, "Makefile"), "all:");
    expect(await augmentConfigWithDetectedTargets(root, config, { allowAutoAdd: false })).toEqual(
      [],
    );
    expect(config.targets).toEqual([]);
    const existing = generateDefaultConfig("swift");
    expect(await augmentConfigWithDetectedTargets(root, existing)).toEqual([]);
    expect(existing.targets).toHaveLength(1);
  });

  it("prefers Go command packages to a root main file", async () => {
    writeFileSync(join(root, "go.mod"), "module demo");
    writeFileSync(join(root, "main.go"), "package main");
    mkdirSync(join(root, "cmd", "hello"), { recursive: true });
    writeFileSync(join(root, "cmd", "hello", "main.go"), "package main");
    expect(await augmentConfigWithDetectedTargets(root, config)).toEqual([
      { name: "hello", type: "executable", reason: "go" },
    ]);
    expect(config.targets[0].buildCommand).toContain("./cmd/hello");
  });

  it("detects Python tests", async () => {
    writeFileSync(join(root, "pyproject.toml"), "[build-system]");
    expect(await augmentConfigWithDetectedTargets(root, config)).toEqual([
      { name: "tests", type: "executable", reason: "python" },
    ]);
    expect(config.targets[0].buildCommand).toContain("python3 -m unittest discover");
  });
});
