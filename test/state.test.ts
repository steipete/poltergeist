import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StateManager } from "../src/state.js";
import type { ExecutableTarget } from "../src/types.js";
import { FileSystemUtils } from "../src/utils/filesystem.js";
import { ProcessManager } from "../src/utils/process-manager.js";

const root = "/test/app";
const target: ExecutableTarget = {
  name: "cli",
  type: "executable",
  buildCommand: "make",
  watchPaths: ["src/**/*"],
  outputPath: "dist/app",
  icon: "assets/app.png",
};
const name = target.name;
const success = { status: "success", timestamp: "2024-01-01T00:00:00Z", duration: 1234 } as const;
const windows = process.platform === "win32";

describe("StateManager", () => {
  let dir: string;
  let file: string;
  let manager: StateManager;
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pg-state-"));
    vi.stubEnv("POLTERGEIST_STATE_DIR", dir);
    manager = new StateManager(root, log);
    file = FileSystemUtils.getStateFilePath(root, name);
  });

  afterEach(() => {
    manager.stopHeartbeat();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  it("persists executable metadata and the last build after the state directory disappears", async () => {
    rmSync(dir, { recursive: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    await manager.initializeState(target);
    vi.setSystemTime(5000);
    await manager.updateBuildStatus(name, success);
    const state = await manager.readState(name);
    expect(state).toMatchObject({
      version: "1.0",
      projectPath: root,
      projectName: "app",
      target: name,
      targetType: "executable",
      process: { pid: process.pid, isActive: true, lastHeartbeat: new Date(5000).toISOString() },
      appInfo: { outputPath: target.outputPath, iconPath: target.icon },
      lastBuild: success,
    });
    expect(await manager.isLocked(name)).toBe(false);
    await manager.cleanup();
    expect((await manager.readState(name))?.process.isActive).toBe(false);
    await manager.removeState(name);
    expect(existsSync(file)).toBe(false);
  });

  it("lists only state files and distinguishes targets and same-named projects", async () => {
    await manager.initializeState(target);
    await manager.initializeState({ ...target, name: "gui" });
    mkdirSync(join(dir, "subdir"));
    writeFileSync(join(dir, "notes.txt"), "");
    writeFileSync(file + ".backup", "");
    expect(basename(file)).toMatch(/^app-[a-f0-9]{8}-cli\.state$/);
    const second = FileSystemUtils.generateStateFileName(root, "gui");
    expect(second).toBe(basename(file).replace("-cli.state", "-gui.state"));
    expect(FileSystemUtils.generateStateFileName("/other/app", name)).not.toBe(basename(file));
    expect((await StateManager.listAllStates()).sort()).toEqual([basename(file), second]);
  });

  it("supports long target names", async () => {
    const longName = "a".repeat(windows ? 100 : 200);
    await manager.initializeState({ ...target, name: longName });
    expect((await manager.readState(longName))?.target).toBe(longName);
  });

  it.each([
    ["malformed JSON", '{ "invalid": json, }'],
    ["incomplete JSON", '{"target": "cli", "process": {'],
    ["missing process data", '{"target":"cli"}'],
  ])("reports %s in a previously valid file", async (_, contents) => {
    await manager.initializeState(target);
    writeFileSync(file, contents);
    expect(await manager.readState(name)).toBeNull();
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to read state for cli:"),
    );
  });

  it("returns no state when another process removes the file", async () => {
    await manager.initializeState(target);
    rmSync(file);
    expect(await manager.readState(name)).toBeNull();
    expect(log.error).not.toHaveBeenCalled();
  });

  it("discards expired lock files and invalid JSON", async () => {
    const lock = file.replace(/\.state$/, ".lock");
    for (const data of [
      JSON.stringify({ pid: process.pid + 1, timestamp: Date.now() - 360_000 }),
      "{",
    ]) {
      writeFileSync(lock, data);
      expect(await manager.isLocked(name)).toBe(false);
      expect(existsSync(lock)).toBe(false);
    }
  });

  it("distinguishes a live foreign process, a stale heartbeat and its own PID after a hostname change", async () => {
    const state = await manager.initializeState(target);
    vi.spyOn(ProcessManager, "isProcessAlive").mockReturnValue(true);
    state.process.pid = process.pid + 1;
    writeFileSync(file, JSON.stringify(state));
    expect(await manager.isLocked(name)).toBe(true);
    state.process.lastHeartbeat = new Date(Date.now() - 600_000).toISOString();
    writeFileSync(file, JSON.stringify(state));
    expect(await manager.isLocked(name)).toBe(false);
    state.process = { ...ProcessManager.createProcessInfo(), hostname: "old-host" };
    writeFileSync(file, JSON.stringify(state));
    expect(await manager.isLocked(name)).toBe(false);
  });

  describe.skipIf(windows)("POSIX state files", () => {
    it("round trips punctuation in target names", async () => {
      const special = 'test@#$%^&*()_+{}|:"<>?';
      await manager.initializeState({ ...target, name: special });
      expect((await manager.readState(special))?.target).toBe(special);
    });

    it("keeps a complete state during overlapping initialization, reads and build writes", async () => {
      await Promise.all([
        manager.initializeState(target),
        manager.updateBuildStatus(name, success),
      ]);
      const writes = Array.from({ length: 10 }, (_, i) =>
        manager.updateBuildStatus(name, {
          ...success,
          status: i % 2 === 0 ? "success" : "failure",
          duration: i + 1,
        }),
      );
      const reads = Array.from({ length: 10 }, () => manager.readState(name));
      const [states] = await Promise.all([Promise.all(reads), Promise.all(writes)]);
      for (const state of states) {
        expect(state).toMatchObject({ target: name, process: { pid: process.pid } });
      }
      const final = await manager.readState(name);
      expect(final?.target).toBe(name);
      expect(final?.lastBuild?.duration).toBeGreaterThanOrEqual(1);
      expect(final?.lastBuild?.duration).toBeLessThanOrEqual(10);
      expect(log.error).not.toHaveBeenCalled();
    });

    it("keeps process data intact across concurrent updates", async () => {
      const state = await manager.initializeState(target);
      await Promise.all(
        Array.from({ length: 5 }, () =>
          manager.updateState(name, { process: { ...state.process } }),
        ),
      );
      expect((await manager.readState(name))?.process).toMatchObject({
        pid: process.pid,
        isActive: true,
      });
    });

    it("updates the heartbeat on the timer and releases the interval on stop", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
      vi.setSystemTime(0);
      await manager.initializeState(target);
      manager.startHeartbeat();
      manager.startHeartbeat();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect
        .poll(async () => (await manager.readState(name))?.process.lastHeartbeat)
        .toBe(new Date(10_000).toISOString());
      manager.stopHeartbeat();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("keeps only ten successful timings when a large failure follows repeated builds", async () => {
      await manager.initializeState(target);
      for (let duration = 1; duration <= 100; duration++) {
        await manager.updateBuildStatus(name, { ...success, duration });
      }
      const failure = { ...success, status: "failure", error: "x".repeat(32_768) } as const;
      await manager.updateBuildStatus(name, failure);
      const state = await manager.readState(name);
      expect(state?.lastBuild).toEqual(failure);
      expect(state?.buildStats).toMatchObject({
        minDuration: 91,
        maxDuration: 100,
        averageDuration: 96,
      });
      expect(state?.buildStats?.successfulBuilds).toHaveLength(10);
    });
  });
});
