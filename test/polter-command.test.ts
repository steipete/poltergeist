import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePolterOptions } from "../src/cli-shared/polter-command.js";
import * as execution from "../src/polter/execution.js";
import { runWrapper } from "../src/polter/runner.js";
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

  function writeStatus(
    status: "success" | "failure" | "building",
    active = true,
    errorOutput?: string[],
  ) {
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
      lastBuildError: errorOutput
        ? { exitCode: 2, errorOutput, timestamp, command: "echo build", lastOutput: [] }
        : undefined,
    };
    const file = join(root, "state", FileSystemUtils.generateStateFileName(root, name));
    writeFileSync(file + ".new", JSON.stringify(state));
    renameSync(file + ".new", file);
    return file;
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

  it("reports a failure that is still present when the lock is checked", async () => {
    const state = writeStatus("failure", true, ["Compilation failed"]);
    const lock = state.replace(/\.state$/, ".lock");
    writeFileSync(lock, JSON.stringify({ pid: process.pid, timestamp: Date.now(), target: name }));
    const result = await runPolter(root, [name]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("Detected active build lock");
    expect(result.stderr).toContain("Compilation failed");
    expect(result.stderr).not.toContain("Detected stuck");
    expect(result.stdout).not.toContain("artifact ran");
  });

  it("uses the lock holder's new result before deciding whether to launch", async () => {
    const state = writeStatus("failure");
    const lock = state.replace(/\.state$/, ".lock");
    writeFileSync(
      lock,
      JSON.stringify({ pid: process.pid + 1, timestamp: Date.now(), target: name }),
    );
    const steps: string[] = [];
    try {
      vi.stubEnv("POLTERGEIST_STATE_DIR", join(root, "state"));
      vi.stubEnv("POLTERGEIST_NO_AUTO_REBUILD", "1");
      vi.stubEnv("POLTER_FORCE_TTY", "0");
      vi.stubEnv("POLTER_DISABLE_TTY", "1");
      vi.spyOn(process, "cwd").mockReturnValue(root);
      vi.spyOn(process, "exit").mockImplementation((code) => {
        throw new Error(`Process exited with code ${code}`);
      });
      // Change state at the lock notification so the poll cannot race the fixture.
      vi.spyOn(console, "log").mockImplementation((message) => {
        if (String(message).includes("Detected active build lock")) {
          writeStatus("success");
          rmSync(lock);
          steps.push("published");
        }
        if (String(message).includes("Build completed successfully")) steps.push("observed");
      });
      vi.spyOn(execution, "executeTarget").mockImplementation(async () => {
        steps.push("launched");
        return 0;
      });
      const options = parsePolterOptions({
        timeout: "5000",
        wait: true,
        logs: false,
        logLines: "5",
      });
      await expect(runWrapper(name, [], options)).rejects.toThrow("Process exited with code 0");
      expect(steps).toEqual(["published", "observed", "launched"]);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ["Another instance of SwiftPM is already running", "SwiftPM"],
    ["another process is already running", "build process"],
    ["resource temporarily unavailable", "build process"],
    ["file is locked", "build process"],
    ["cannot obtain lock", "build process"],
  ])("uses the complete failure to diagnose %s but only prints the tail", async (line, kind) => {
    writeStatus("failure", true, [line, "one", "two", "three"]);
    const result = await runPolter(root, [name]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`Detected stuck ${kind}`);
    expect(result.stderr).toContain("exit code 2");
    expect(result.stderr).not.toContain(line);
    expect(result.stderr).toMatch(/one\s+two\s+three/);
    expect(result.stdout).not.toContain("artifact ran");
  });

  it("reports a failure while waiting without launching the artifact", async () => {
    writeStatus("building");
    const result = await runPolter(root, [name, "--timeout", "5000"], () => writeStatus("failure"));
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Build failed");
    expect(result.stdout).not.toContain("artifact ran");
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
