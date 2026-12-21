import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTempProject } from "./helpers/temp-project.js";

describe("poltergeist.ts", () => {
  const wrapper = resolve("poltergeist.ts");
  let cwd: string;

  beforeAll(() => {
    cwd = createTempProject("poltergeist-wrapper-");
    writeFileSync(
      join(cwd, "poltergeist.config.json"),
      JSON.stringify({
        version: "1.0",
        projectType: "node",
        targets: [
          {
            name: "sample",
            type: "executable",
            buildCommand: "echo sample",
            outputPath: "./sample",
            watchPaths: ["src/**"],
          },
        ],
      }),
    );
  });
  afterAll(() => {
    if (cwd) rmSync(cwd, { recursive: true, force: true });
  });

  function run(args: string[], expected = 0) {
    const result = spawnSync(process.execPath, [wrapper, ...args], {
      cwd,
      env: { ...process.env, POLTERGEIST_STATE_DIR: join(cwd, "state"), NO_COLOR: "1" },
      encoding: "utf8",
      timeout: 15000,
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr || result.stdout).toBe(expected);
    return expected ? result.stderr : result.stdout;
  }

  it("sends the same help to stderr on missing arguments and stdout on --help", () => {
    const help = run(["--help"]);
    expect(run([], 1).trim()).toBe(help.trim());
    for (const text of [
      "USAGE",
      "poltergeist <command> [options]",
      "The ghost that keeps your projects fresh",
      "COMMANDS",
      "start, haunt",
      "status",
      "stop, rest",
      "list",
      "clean",
    ])
      expect(help).toContain(text);
  });

  it("shows the package version", () => {
    expect(run(["--version"]).trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("lists the configured target", () => {
    const output = run(["list"]);
    expect(output).toContain("Configured Targets");
    expect(output).toContain("sample");
  });

  it("reports the target in text and JSON", () => {
    const output = run(["status"]);
    expect(output).toContain("Poltergeist Status");
    expect(output).toContain("Target:");
    expect(output).toContain("sample");
    expect(JSON.parse(run(["status", "--json"]))).toMatchObject({
      sample: { status: "not running" },
    });
  });

  it("rejects invalid commands and options", () => {
    expect(run(["unknown-command"], 1)).toContain("unknown command");
    expect(run(["status", "--invalid-option"], 1)).toContain("unknown option");
  });
});
