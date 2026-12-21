import { ChildProcess, spawn } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnBunDaemon, type bunRuntime } from "../src/daemon/daemon-manager-bun.js";
import { DaemonManager } from "../src/daemon/daemon-manager.js";
import { ProcessManager } from "../src/utils/process-manager.js";
import type { PoltergeistConfig } from "../src/types.js";
import { createMockLogger } from "./helpers.js";

vi.mock("child_process", async (original) => ({
  ...(await original<typeof import("child_process")>()),
  spawn: vi.fn(),
}));

const config: PoltergeistConfig = { version: "1.0", projectType: "node", targets: [] };

// The manager creates the state directory asynchronously. Wait for spawn before advancing time.
function nextChild() {
  const ready = Promise.withResolvers<ChildProcess>();
  vi.mocked(spawn).mockImplementationOnce(() => {
    const child = new ChildProcess();
    vi.spyOn(child, "kill").mockReturnValue(true);
    vi.spyOn(child, "unref").mockImplementation(() => {});
    child.disconnect = vi.fn();
    ready.resolve(child);
    return child;
  });
  return ready.promise;
}

describe("daemon startup", () => {
  let projectRoot: string;
  let manager: DaemonManager;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), "daemon-startup-"));
    vi.stubEnv("POLTERGEIST_STATE_DIR", projectRoot);
    vi.stubEnv("POLTERGEIST_DAEMON_TIMEOUT", undefined);
    vi.useFakeTimers();
    manager = new DaemonManager(createMockLogger());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.mocked(spawn).mockReset();
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 3 });
  });

  it.each([
    [undefined, 30000],
    ["5000", 5000],
    ["0", 30000],
    ["invalid", 30000],
  ] as const)("enforces the startup deadline for %s without retrying", async (value, delay) => {
    vi.stubEnv("POLTERGEIST_DAEMON_TIMEOUT", value);
    const spawned = nextChild();
    const startup = manager.startDaemonWithRetry(config, { projectRoot });
    const rejected = expect(startup).rejects.toThrow(
      `Daemon startup timeout after ${delay}ms. Try setting POLTERGEIST_DAEMON_TIMEOUT`,
    );
    const child = await spawned;
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(child.kill).toHaveBeenCalledOnce();
    expect(spawn).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    "backs off for one and two seconds before a final attempt (success=%s)",
    async (success) => {
      const attempts = [nextChild(), nextChild(), nextChild()];
      const startup = manager.startDaemonWithRetry(config, { projectRoot });
      const result = success
        ? expect(startup).resolves.toBe(12345)
        : expect(startup).rejects.toThrow(
            "Failed to start daemon after 3 attempts: startup failed",
          );
      const failure = { type: "error", error: "startup failed" };
      for (const [i, delay] of [1000, 2000].entries()) {
        (await attempts[i]).emit("message", failure);
        await vi.advanceTimersByTimeAsync(delay - 1);
        expect(spawn).toHaveBeenCalledTimes(i + 1);
        await vi.advanceTimersByTimeAsync(1);
      }
      const last = await attempts[2];
      last.emit("message", success ? { type: "started", pid: 12345 } : failure);
      await result;
      expect(spawn).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
      if (success) {
        expect(last.disconnect).toHaveBeenCalledOnce();
        expect(last.unref).toHaveBeenCalledOnce();
      }
    },
  );

  it("rejects another start while the recorded daemon is alive", async () => {
    const spawned = nextChild();
    const startup = manager.startDaemonWithRetry(config, { projectRoot });
    (await spawned).emit("message", { type: "started", pid: 12345 });
    await startup;
    vi.spyOn(ProcessManager, "isProcessAlive").mockReturnValue(true);
    await expect(manager.startDaemonWithRetry(config, { projectRoot }, 1)).rejects.toThrow(
      "Daemon already running",
    );
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("retains the last spawn error when retries run out", async () => {
    const failed = Promise.withResolvers<void>();
    vi.mocked(spawn).mockImplementation(() => {
      failed.resolve();
      throw new Error("spawn ENOMEM");
    });
    const result = expect(manager.startDaemonWithRetry(config, { projectRoot }, 2)).rejects.toThrow(
      "Failed to start daemon after 2 attempts: spawn ENOMEM",
    );
    await failed.promise;
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it.each(["error", "exit"])("cancels the startup timer on %s", async (event) => {
    const spawned = nextChild();
    const startup = manager.startDaemonWithRetry(config, { projectRoot }, 1);
    const child = await spawned;
    if (event === "error") child.emit("error", new Error("crashed"));
    else child.emit("exit", 2, null);
    await expect(startup).rejects.toThrow(
      event === "error" ? "Failed to spawn daemon: crashed" : "Daemon exited with code 2",
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Bun standalone startup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(["started", "error", "no IPC"])(
    "handles %s after detaching the daemon",
    async (response) => {
      vi.useFakeTimers();
      const unref = vi.fn();
      const spawn = vi.fn<NonNullable<ReturnType<typeof bunRuntime>>["spawn"]>(() => ({
        pid: 200,
        unref,
      }));
      vi.stubGlobal("Bun", { spawn, file: (path: string) => path });
      const result = spawnBunDaemon(
        "poltergeist",
        "args.json",
        "/project",
        "app.log",
        createMockLogger(),
      );
      expect(spawn).toHaveBeenCalledWith(
        ["poltergeist", "--daemon-mode", "args.json"],
        expect.objectContaining({
          cwd: "/project",
          stdio: ["ignore", "app.log", "app.log"],
        }),
      );
      expect(unref).toHaveBeenCalledOnce();
      const [, options] = spawn.mock.calls[0];
      if (response === "no IPC") {
        await vi.advanceTimersByTimeAsync(2000);
        await expect(result).resolves.toBe(200);
      } else if (response === "started") {
        options.ipc({ type: "started", pid: 300 });
        await expect(result).resolves.toBe(300);
      } else {
        options.ipc({ type: "error", error: "failed to start" });
        await expect(result).rejects.toThrow("failed to start");
      }
    },
  );
});
