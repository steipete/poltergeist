import { rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SimpleLogger } from "../src/logger.js";
import { getBuildStatus } from "../src/polter/build-status.js";
import { getTimeAgo } from "../src/polter/time.js";
import { StateManager } from "../src/state.js";
import type { Target } from "../src/types.js";
import { FileSystemUtils } from "../src/utils/filesystem.js";
import { createTempProject } from "./helpers/temp-project.js";

describe("polter state files", () => {
  const target: Target = {
    name: "my-app",
    type: "executable",
    buildCommand: "make",
    outputPath: "app",
    watchPaths: ["src"],
  };
  let root: string;
  let stateFile: string;

  beforeEach(() => {
    root = createTempProject("polter-state-");
    vi.stubEnv("POLTERGEIST_STATE_DIR", join(root, "state"));
    stateFile = FileSystemUtils.getStateFilePath(root, target.name);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    ["success", 0, "success"],
    ["failure", 0, "failed"],
    ["building", 0, "building"],
    ["idle", 0, "unknown"],
    ["success", 60_000, "poltergeist-not-running"],
  ] as const)("reads %s with a %i ms old heartbeat as %s", async (status, age, expected) => {
    const timestamp = new Date(Date.now() - age).toISOString();
    writeFileSync(
      stateFile,
      JSON.stringify({
        process: { pid: process.pid, isActive: true, lastHeartbeat: timestamp },
        lastBuild: { status, timestamp },
      }),
    );
    expect(await getBuildStatus(root, target)).toBe(expected);
  });

  it("recognizes another process's lock beside the state file until it is removed", async () => {
    expect(dirname(stateFile)).toBe(join(root, "state"));
    expect(basename(stateFile)).toMatch(/^polter-state-.+-[a-f0-9]{8}-my-app\.state$/);
    const manager = new StateManager(root, new SimpleLogger(undefined, "error"));
    const lock = stateFile.replace(/\.state$/, ".lock");
    expect(await manager.isLocked(target.name)).toBe(false);
    writeFileSync(lock, JSON.stringify({ pid: process.pid + 1, timestamp: Date.now() }));
    expect(await manager.isLocked(target.name)).toBe(true);
    rmSync(lock);
    expect(await manager.isLocked(target.name)).toBe(false);
  });
});

it.each([
  [1, "1 second ago"],
  [60, "1 minute ago"],
  [120, "2 minutes ago"],
  [3600, "1 hour ago"],
  [86400, "1 day ago"],
] as const)("formats a failure from %i seconds ago", (seconds, expected) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  try {
    expect(getTimeAgo(new Date(-seconds * 1000))).toBe(expected);
  } finally {
    clock.mockRestore();
  }
});
