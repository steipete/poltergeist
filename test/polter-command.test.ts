import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileSystemUtils } from "../src/utils/filesystem.js";
import { runPolter } from "./helpers/run-polter.js";
import { createTempProject } from "./helpers/temp-project.js";

describe("polter build status", () => {
  let root: string;
  const name = "test-app";

  beforeEach(() => {
    root = createTempProject("polter-test-");
    mkdirSync(join(root, "state"));
    const target = {
      name,
      type: "executable",
      enabled: true,
      buildCommand: "echo build",
      outputPath: "./app.js",
      watchPaths: ["src/**/*.js"],
    };
    writeFileSync(
      join(root, "poltergeist.config.json"),
      JSON.stringify({ version: "1.0", projectType: "node", targets: [target] }),
    );
    writeFileSync(join(root, "app.js"), 'console.log("artifact ran")');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function writeStatus(status: "success" | "failure" | "building", active = true) {
    const timestamp = new Date().toISOString();
    const state = {
      version: "1.0",
      projectPath: root,
      projectName: basename(root),
      target: name,
      process: {
        pid: process.pid,
        isActive: active,
        startTime: timestamp,
        lastHeartbeat: timestamp,
      },
      lastBuild: { status, timestamp },
    };
    const file = join(root, "state", FileSystemUtils.generateStateFileName(root, name));
    writeFileSync(file + ".new", JSON.stringify(state));
    renameSync(file + ".new", file);
  }

  it("runs a fresh artifact", async () => {
    writeStatus("success");
    const result = await runPolter(root, [name, "--verbose"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Build successful");
    expect(result.stdout).toContain("artifact ran");
  });

  it("waits for a successful build before launching", async () => {
    writeStatus("building");
    const result = await runPolter(root, [name, "--timeout", "5000"], () => writeStatus("success"));
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/Build in progress.*Build completed successfully.*artifact ran/s);
  });

  it("blocks a failed artifact unless forced", async () => {
    writeStatus("failure");
    const blocked = await runPolter(root, [name]);
    expect(blocked.exitCode).toBe(1);
    expect(blocked.stderr).toContain("Last build failed");
    expect(blocked.stdout).not.toContain("artifact ran");

    const forced = await runPolter(root, [name, "--force"]);
    expect(forced.exitCode).toBe(0);
    expect(forced.stderr).toContain("Running despite build failure");
    expect(forced.stdout).toContain("artifact ran");
  });

  it("warns when the daemon is offline", async () => {
    writeStatus("success", false);
    const result = await runPolter(root, [name]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain("Executing potentially stale binary");
    expect(result.stdout).toContain("artifact ran");
  });

  it.each([
    { flags: ["--no-wait"], message: "Build in progress and --no-wait specified" },
    { flags: ["--timeout", "50"], message: "Build timeout after 50ms" },
  ])("does not launch an unfinished artifact with $flags", async ({ flags, message }) => {
    writeStatus("building");
    const result = await runPolter(root, [name, ...flags]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(message);
    expect(result.stdout).not.toContain("artifact ran");
  });
});
