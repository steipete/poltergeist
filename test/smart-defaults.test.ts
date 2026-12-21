import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ConfigLoader } from "../src/config.js";
import { ConfigurationManager } from "../src/utils/config-manager.js";
import { createTempProject } from "./helpers/temp-project.js";

let root: string;
let file: string;
beforeEach(() => {
  root = createTempProject("poltergeist-defaults-");
  file = join(root, "poltergeist.config.json");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("loads an executable with only its build, output and watch settings", async () => {
  writeFileSync(
    file,
    JSON.stringify({
      version: "1.0",
      projectType: "swift",
      targets: [
        {
          name: "app",
          type: "executable",
          buildCommand: "swift build",
          outputPath: ".build/debug/App",
          watchPaths: ["Sources/**/*.swift"],
        },
      ],
    }),
  );
  const config = new ConfigLoader(file).loadConfig();
  const discovered = await ConfigurationManager.getConfig(file);
  for (const loaded of [config, discovered.config]) {
    expect(loaded.projectType).toBe("swift");
    expect(loaded.targets[0]).toMatchObject({ name: "app", type: "executable", enabled: true });
    expect(loaded.targets[0].settlingDelay).toBeUndefined();
    expect(loaded.targets[0].debounceInterval).toBeUndefined();
  }
});

it("keeps brace globs, explicit sounds and exclusions alongside Watchman defaults", () => {
  const watchPaths = [
    "src/**/*.{c,cpp,h}",
    "{include,src}/**/*.{h,hpp}",
    "{CMakeLists.txt,Makefile}",
  ];
  writeFileSync(
    file,
    JSON.stringify({
      version: "1.0",
      projectType: "cmake",
      targets: [
        {
          name: "lib",
          type: "cmake-library",
          targetName: "lib",
          libraryType: "static",
          buildType: "Debug",
          watchPaths,
        },
      ],
      watchman: { excludeDirs: ["build"] },
      notifications: { successSound: "Glass", failureSound: "Basso" },
    }),
  );
  const config = new ConfigLoader(file).loadConfig();
  expect(config.projectType).toBe("cmake");
  expect(config.targets[0].watchPaths).toEqual(watchPaths);
  expect(config.watchman).toMatchObject({
    excludeDirs: ["build"],
    useDefaultExclusions: true,
    maxFileEvents: 10000,
  });
  expect(config.notifications).toMatchObject({ successSound: "Glass", failureSound: "Basso" });
});
