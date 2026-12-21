import { describe, expect, it } from "vitest";
import { WatchmanConfigManager } from "../src/watchman-config.js";
import { createMockLogger } from "./helpers.js";

describe("Watchman patterns", () => {
  const manager = new WatchmanConfigManager("/project", createMockLogger());

  it.each([
    ["*.js", "**/*.js"],
    ["*.ts", "**/*.ts"],
    ["./*.go", "**/*.go"],
    ["src/*.rs", "src/**/*.rs"],
    ["./lib/*.ts", "./lib/**/*.ts"],
    ["./*.pkg/*.ts", "./*.pkg/**/*.ts"],
    ["tests/", "tests/**"],
  ])("normalizes %s to %s", (input, expected) => {
    const pattern = manager.normalizeWatchPattern(input);
    expect(pattern).toBe(expected);
    expect(() => manager.validateWatchPattern(pattern)).not.toThrow();
  });

  it.each([
    "**/*.js",
    "src/**/*.ts",
    "package.json",
    "./package.json",
    "src/index.ts",
    "src/**/test/*.spec.ts",
    "**/*.{js,ts}",
    "src/lib/*.ts",
  ])("preserves %s", (pattern) => {
    expect(manager.normalizeWatchPattern(pattern)).toBe(pattern);
  });

  it.each(["", null, undefined])("rejects %s", (pattern) => {
    for (const method of ["normalizeWatchPattern", "validateWatchPattern"] as const) {
      expect(() => manager[method](pattern as string)).toThrow(
        "Watch pattern must be a non-empty string",
      );
    }
  });

  it.each([".git/**", "node_modules/**", ".build/**"])("warns for %s", (pattern) => {
    const logger = createMockLogger();
    new WatchmanConfigManager("/project", logger).validateWatchPattern(pattern);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("commonly excluded directory"),
    );
  });
});
