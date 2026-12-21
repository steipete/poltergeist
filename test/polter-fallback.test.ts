import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runPolter } from "./helpers/run-polter.js";
import { createTempProject } from "./helpers/temp-project.js";

describe("polter fallback behavior", () => {
  let root: string;

  beforeEach(() => {
    root = createTempProject("polter-fallback-");
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("shows the resolved script and a stale warning in verbose mode without a config", async () => {
    const binary = join(root, "test-cli.js");
    writeFileSync(binary, 'console.log("test-output");');
    const result = await runPolter(root, ["--verbose", "test-cli.js"]);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain(
      "No poltergeist.config.json found - attempting stale execution",
    );
    expect(result.stderr).toContain("Executing potentially stale binary");
    expect(result.stdout).toContain(`Project root: ${root}`);
    expect(result.stdout).toContain(`Binary path: ${binary}`);
    expect(result.stdout).toContain("Status: Executing without build verification");
    expect(result.stdout).toContain("Running binary: test-cli.js (potentially stale)");
    expect(result.stdout).toContain("test-output");
  });

  it("lists configured targets when falling back to an unknown target", async () => {
    const target = {
      name: "other-target",
      type: "executable",
      enabled: true,
      outputPath: "./other-binary",
      buildCommand: "echo build",
      watchPaths: ["src/**/*.ts"],
    };
    writeFileSync(
      join(root, "poltergeist.config.json"),
      JSON.stringify({ version: "1.0", projectType: "node", targets: [target] }),
    );
    writeFileSync(join(root, "test-cli.js"), 'console.log("fallback-output");');
    const result = await runPolter(root, ["--verbose", "test-cli.js"]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain("Target 'test-cli.js' not found in config");
    expect(result.stderr).toContain("Available configured targets:");
    expect(result.stderr).toContain("other-target");
    expect(result.stdout).toContain("fallback-output");
  });

  it("prints the search paths when the binary is missing", async () => {
    const result = await runPolter(root, ["nonexistent-cli"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Binary not found for target 'nonexistent-cli'");
    expect(result.stderr).toContain("Tried the following locations:");
    expect(result.stderr).toContain(join(root, "dist", "nonexistent-cli.js"));
    expect(result.stderr).toContain("Try running: poltergeist start");
  });

  it.each([
    ["test-cli", "build/test-cli.js"],
    ["myapp-cli", "myapp.js"],
    ["tool.mjs", "tool.mjs"],
    ["demo.cjs", "demo.cjs"],
  ])("runs %s via %s and preserves its arguments", async (target, script) => {
    mkdirSync(join(root, "build"));
    writeFileSync(join(root, script), "console.log(process.argv[2]);", { mode: 0o644 });
    const result = await runPolter(root, [target, "--", "--sample"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`Running binary: ${target} (potentially stale)`);
    expect(result.stdout).toContain("--sample");
  });
});
