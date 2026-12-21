import { ChildProcess, spawn } from "child_process";
import { mkdtempSync, readFileSync, rmSync, WriteStream, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PassThrough } from "stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExecutableBuilder } from "../src/builders/executable-builder.js";
import { createLogger } from "../src/logger.js";
import { StateManager } from "../src/state.js";
import type { ExecutableTarget } from "../src/types.js";

vi.mock("child_process", async (original) => ({
  ...(await original<typeof import("child_process")>()),
  spawn: vi.fn(),
  execSync: vi.fn(() => "abc123"),
}));

const target: ExecutableTarget = {
  name: "test-app",
  type: "executable",
  buildCommand: "build-app",
  watchPaths: ["**/*.ts"],
  outputPath: "test-app",
  enabled: true,
};

function buildProcess(stdout: string[], stderr: string[], exitCode: number | null) {
  const child = Object.assign(new ChildProcess(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  vi.mocked(spawn).mockImplementationOnce(() => {
    queueMicrotask(() => {
      for (const line of stdout) child.stdout.write(line + "\n");
      for (const line of stderr) child.stderr.write(line + "\n");
      if (exitCode !== null) child.emit("close", exitCode);
    });
    return child;
  });
  return child;
}

describe("build output", () => {
  let root: string;
  let builder: ExecutableBuilder;
  let state: StateManager;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "poltergeist-output-"));
    const logger = createLogger("error");
    state = new StateManager(root, logger);
    builder = new ExecutableBuilder(target, root, logger, state);
    writeFileSync(join(root, target.outputPath), "artifact");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.mocked(spawn).mockReset();
    await state.removeState(target.name);
    rmSync(root, { recursive: true, force: true });
  });

  it("records a spawn error once even if close arrives during the state write", async () => {
    const save = vi.spyOn(state, "updateBuildError");
    const child = Object.assign(new ChildProcess(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    vi.mocked(spawn).mockImplementationOnce(() => {
      queueMicrotask(() => {
        child.emit("error", new Error("spawn ENOENT"));
        child.emit("close", -2);
      });
      return child;
    });

    const result = await builder.build([]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "failure", error: "spawn ENOENT" });
    expect((await state.readState(target.name))?.lastBuildError).toMatchObject({
      exitCode: -1,
      errorOutput: ["spawn ENOENT"],
    });
  });

  it("streams separate chunks to stdout before the child exits", async () => {
    const child = buildProcess(["Building", "Compiling"], [], null);
    const output: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      output.push(chunk.toString());
      if (output.length === 2) queueMicrotask(() => child.emit("close", 0));
      return true;
    });
    expect((await builder.build([])).status).toBe("success");
    expect(output).toEqual(["Building\n", "Compiling\n"]);
    expect(spawn).toHaveBeenCalledWith(
      target.buildCommand,
      expect.objectContaining({ stdio: ["inherit", "pipe", "pipe"] }),
    );
  });

  it("saves diagnostics and recent stdout while giving stderr precedence in the summary", async () => {
    const steps = Array.from({ length: 25 }, (_, i) => "Build step " + i);
    const errors = ["error TS2345: invalid argument", "error TS2339: missing property"];
    buildProcess(steps, errors, 127);
    const result = await builder.build([]);
    expect(result.status).toBe("failure");
    expect(result.errorSummary).toContain("TS2345");
    expect(result.errorSummary).not.toContain("Build step");
    expect((await state.readState(target.name))?.lastBuildError).toMatchObject({
      exitCode: 127,
      command: target.buildCommand,
      errorOutput: errors,
      lastOutput: steps.slice(-20),
    });
  });

  it("includes the most recent stdout when stderr is empty", async () => {
    buildProcess(["Compiling", "No such file"], [], 1);
    expect((await builder.build([])).error).toContain("No such file");
  });

  it("flushes both output streams to the log before resolving", async () => {
    const logFile = join(root, "build.log");
    buildProcess(["First", "Second"], ["Warning"], 0);
    const result = await builder.build([], { captureLogs: true, logFile });
    expect(result.status).toBe("success");
    expect(readFileSync(logFile, "utf8")).toBe("First\nSecond\nWarning\n");
  });

  it("kills the child if the log cannot be opened", async () => {
    const child = buildProcess(["partial output"], [], null);
    const kill = vi.spyOn(child, "kill").mockImplementation((signal) => {
      child.emit("close", null, signal);
      return true;
    });
    const result = await builder.build([], { captureLogs: true, logFile: root });
    expect(kill).toHaveBeenCalledWith("SIGKILL");
    expect(result.status).toBe("failure");
    expect(result.error).toMatch(/Failed to write build log: .*EISDIR/);
  });

  it.each(["callback", "destroyed stream"])(
    "reports the final flush error from the %s",
    async (source) => {
      const failure = Object.assign(new Error("ENOSPC: disk full"), { code: "ENOSPC" });
      vi.spyOn(WriteStream.prototype, "end").mockImplementation(function (
        this: WriteStream,
        ...args: unknown[]
      ) {
        const callback = args.find((arg) => typeof arg === "function");
        if (source === "destroyed stream") {
          Object.defineProperty(this, "errored", { value: failure });
          this.destroy();
          callback?.();
        } else {
          this.destroy();
          queueMicrotask(() => callback?.(failure));
        }
        return this;
      });
      buildProcess(["last line"], [], 0);
      const result = await builder.build([], { captureLogs: true, logFile: join(root, "log") });
      expect(result.status).toBe("failure");
      expect(result.error).toMatch(/Failed to write build log: .*ENOSPC/);
    },
  );
});
