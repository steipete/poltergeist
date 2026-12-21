import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { CMakeExecutableBuilder, CMakeLibraryBuilder } from "../src/builders/index.js";
import { createLogger } from "../src/logger.js";
import { StateManager } from "../src/state.js";

const root = mkdtempSync(join(tmpdir(), "cmake-output-"));
const logger = createLogger("error");
const state = new StateManager(root, logger);
const target = {
  name: "demo",
  enabled: true,
  targetName: "demo",
  watchPaths: [],
  outputPath: "custom",
};

function artifact(path: string) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "");
  return file;
}

afterEach(() => rmSync(root, { recursive: true, force: true }));

it("prefers an explicit executable over the build type and bin subdirectories", () => {
  const builder = new CMakeExecutableBuilder(
    { ...target, type: "cmake-executable" },
    root,
    logger,
    state,
  );
  const name = process.platform === "win32" ? "demo.exe" : "demo";
  expect(builder.getOutputInfo()).toBeUndefined();
  const bin = artifact("build/bin/" + name);
  expect(builder.getOutputInfo()).toBe(bin);
  const debug = artifact("build/Debug/" + name);
  expect(builder.getOutputInfo()).toBe(debug);
  const explicit = artifact("custom");
  expect(builder.getOutputInfo()).toBe(explicit);
});

it("prefers the platform's shared library extension before choosing a directory", () => {
  const builder = new CMakeLibraryBuilder(
    { ...target, type: "cmake-library", libraryType: "shared" },
    root,
    logger,
    state,
  );
  const windows = process.platform === "win32";
  artifact(
    windows
      ? "build/demo.lib"
      : process.platform === "darwin"
        ? "build/libdemo.so"
        : "build/libdemo.a",
  );
  const file = artifact(
    "build/lib/Debug/" +
      (windows ? "demo.dll" : process.platform === "darwin" ? "libdemo.dylib" : "libdemo.so"),
  );
  expect(builder.getOutputInfo()).toBe(file);
});
