import { afterEach, describe, expect, it, vi } from "vitest";
import { IntelligentBuildQueue } from "../src/build-queue.js";
import { FileSystemUtils } from "../src/utils/filesystem.js";
import { Poltergeist } from "../src/poltergeist.js";
import { createMockBuilder, createTestHarness } from "./helpers.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function startup(count: number, failing?: string) {
  vi.stubEnv("ENABLE_QUEUE_FOR_TESTS", "1");
  const { config, deps, logger } = createTestHarness({
    targets: Array.from({ length: count }, (_, i) => ({
      name: `app${i}`,
      type: "executable" as const,
      enabled: true,
      buildCommand: "echo ok",
      outputPath: "app.js",
      watchPaths: ["src/**/*.ts"],
    })),
  });
  const built: string[] = [];
  vi.mocked(deps.builderFactory.createBuilder).mockImplementation(({ name }) => {
    const builder = createMockBuilder(name);
    vi.mocked(builder.build).mockImplementation(async (files) => {
      built.push(name);
      expect(files).toEqual(["initial-build"]);
      return {
        targetName: name,
        status: name === failing ? "failure" : "success",
        error: name === failing ? "compiler failed" : undefined,
        timestamp: new Date().toISOString(),
      };
    });
    return builder;
  });
  return { app: new Poltergeist(config, "/project", logger, deps), built, notifier: deps.notifier };
}

describe("queued initial builds", () => {
  it("starts a daemon build for the selected target and keeps watching after failure", async () => {
    const { app, built, notifier } = startup(2, "app1");
    try {
      await app.startDaemon("app1");
      await vi.waitFor(() => expect(notifier?.notifyBuildFailed).toHaveBeenCalledTimes(1));
      expect(built).toEqual(["app1"]);
    } finally {
      await app.stop();
    }
  });

  it("does not schedule initial daemon builds while paused", async () => {
    vi.spyOn(FileSystemUtils, "readPauseFlag").mockReturnValue(true);
    const { app } = startup(1);
    const enqueue = vi.spyOn(IntelligentBuildQueue.prototype, "queueTargetBuild");
    try {
      await app.startDaemon();
      expect(enqueue).not.toHaveBeenCalled();
    } finally {
      await app.stop();
    }
  });

  it("observes even builds that finish before all targets are queued", async () => {
    const { app, built, notifier } = startup(4);
    try {
      await app.start();
      expect(built.sort()).toEqual(["app0", "app1", "app2", "app3"]);
      expect(notifier?.notifyBuildComplete).toHaveBeenCalledTimes(4);
    } finally {
      await app.stop();
    }
  });

  it("reports a fast failure once and rejects startup", async () => {
    const enqueue = vi.spyOn(IntelligentBuildQueue.prototype, "queueTargetBuild");
    const { app, notifier } = startup(20, "app0");
    try {
      await expect(app.start()).rejects.toThrow("compiler failed");
      expect(enqueue).toHaveBeenCalledTimes(20);
      expect(notifier?.notifyBuildFailed).toHaveBeenCalledTimes(1);
    } finally {
      await app.stop();
    }
  });

  it("delivers a single notification for a single queued target", async () => {
    const { app, notifier } = startup(1);
    try {
      await app.start();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(notifier?.notifyBuildComplete).toHaveBeenCalledTimes(1);
    } finally {
      await app.stop();
    }
  });
});
