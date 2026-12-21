import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntelligentBuildQueue } from "../src/build-queue.js";
import { PriorityEngine } from "../src/priority-engine.js";
import type { BuildSchedulingConfig, Target } from "../src/types.js";
import {
  createControllableMockBuilder,
  createMockBuilder,
  createMockLogger,
  waitForAsync,
} from "./helpers.js";

describe("IntelligentBuildQueue", () => {
  let buildQueue: IntelligentBuildQueue;
  let priorityEngine: PriorityEngine;
  let config: BuildSchedulingConfig;
  let targets: Target[];
  let logger: ReturnType<typeof createMockLogger>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T10:00:00Z"));

    logger = createMockLogger();
    config = {
      parallelization: 2,
      prioritization: {
        enabled: true,
        focusDetectionWindow: 300000, // 5 minutes
        priorityDecayTime: 1800000, // 30 minutes
        buildTimeoutMultiplier: 2.0,
      },
    };

    targets = [
      {
        name: "frontend",
        type: "executable",
        enabled: true,
        buildCommand: "npm run build",
        outputPath: "./dist/frontend",
        watchPaths: ["frontend/**/*.ts"],
      },
      {
        name: "backend",
        type: "executable",
        enabled: true,
        buildCommand: "cargo build",
        outputPath: "./target/backend",
        watchPaths: ["backend/**/*.rs"],
      },
      {
        name: "shared",
        type: "library",
        enabled: true,
        buildCommand: "tsc",
        outputPath: "./lib/shared",
        libraryType: "static",
        watchPaths: ["shared/**/*.ts"],
      },
    ];

    priorityEngine = new PriorityEngine(config, logger);
    buildQueue = new IntelligentBuildQueue(config, logger, priorityEngine);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function register(index: number) {
    const target = targets[index];
    const control = createControllableMockBuilder(target.name);
    buildQueue.registerTarget(target, control.builder);
    return control;
  }

  it("starts only the targets affected by a batch of changes", async () => {
    const frontend = register(0);
    const backend = register(1);
    const shared = register(2);
    const files = ["frontend/src/app.ts", "backend/src/main.rs"];
    await buildQueue.onFileChanged(files, targets);

    expect(frontend.builder.build).toHaveBeenCalledWith(files, expect.any(Object));
    expect(backend.builder.build).toHaveBeenCalledWith(files, expect.any(Object));
    expect(shared.builder.build).not.toHaveBeenCalled();
    expect(buildQueue.getQueueStatus().running.map((item) => item.target)).toEqual([
      "frontend",
      "backend",
    ]);
  });

  it("coalesces changes during a build into one ordered, deduplicated follow-up", async () => {
    const frontend = register(0);
    await buildQueue.queueTargetBuild(targets[0]);
    for (const file of ["a", "b", "a"]) {
      await buildQueue.onFileChanged([`frontend/src/${file}.ts`], targets);
    }
    expect(frontend.builder.build).toHaveBeenCalledTimes(1);
    frontend.complete();
    await waitForAsync();
    expect(frontend.builder.build).toHaveBeenCalledTimes(2);
    expect(frontend.builder.build).toHaveBeenLastCalledWith(
      ["frontend/src/a.ts", "frontend/src/b.ts"],
      expect.any(Object),
    );
  });

  it.each([1, 2, 10])("limits active jobs to %i", async (parallelization) => {
    config.parallelization = parallelization;
    const jobs = targets.map((_, index) => register(index));
    for (const target of targets) await buildQueue.queueTargetBuild(target);

    const active = Math.min(parallelization, jobs.length);
    expect(buildQueue.getQueueStatus().running).toHaveLength(active);
    expect(buildQueue.getQueueStatus().pending).toHaveLength(jobs.length - active);
    jobs[0].complete();
    await waitForAsync();
    expect(buildQueue.getQueueStatus().running).toHaveLength(Math.min(active, jobs.length - 1));
  });

  describe("Queue processing", () => {
    it("should serialize CMake targets that share a build tree", async () => {
      const cmakeApp: Target = {
        name: "cmake-app",
        type: "cmake-executable",
        targetName: "cmake-app",
        watchPaths: ["src/**/*.cpp"],
      };
      const cmakeLibrary: Target = {
        name: "cmake-library",
        type: "cmake-library",
        targetName: "cmake-library",
        libraryType: "static",
        watchPaths: ["src/**/*.cpp"],
      };

      const app = createControllableMockBuilder(cmakeApp.name);
      const library = createControllableMockBuilder(cmakeLibrary.name);
      const frontend = createControllableMockBuilder(targets[0].name);

      buildQueue.registerTarget(cmakeApp, app.builder);
      buildQueue.registerTarget(cmakeLibrary, library.builder);
      buildQueue.registerTarget(targets[0], frontend.builder);

      await buildQueue.queueTargetBuild(cmakeApp);
      await buildQueue.queueTargetBuild(cmakeLibrary);
      await buildQueue.queueTargetBuild(targets[0]);

      expect(buildQueue.getQueueStatus()).toMatchObject({
        running: expect.arrayContaining([
          expect.objectContaining({ target: "cmake-app" }),
          expect.objectContaining({ target: "frontend" }),
        ]),
        pending: [expect.objectContaining({ target: "cmake-library" })],
      });

      app.complete();
      await waitForAsync();

      expect(buildQueue.getQueueStatus().running).toEqual(
        expect.arrayContaining([expect.objectContaining({ target: "cmake-library" })]),
      );

      library.complete();
      frontend.complete();
    });

    it("orders waiting targets by priority and keeps all pending files", async () => {
      config.parallelization = 1;
      const frontend = register(0);
      const backend = register(1);
      const blocker = register(2);
      await buildQueue.queueTargetBuild(targets[2]);
      await buildQueue.onFileChanged(["backend/src/main.rs"], targets);
      await buildQueue.onFileChanged(["frontend/src/a.ts"], targets);
      await buildQueue.onFileChanged(["frontend/src/b.ts"], targets);
      const pending = buildQueue.getQueueStatus().pending;
      expect(pending).toEqual(buildQueue.getPriorityInfo().queue);
      expect(pending.map((entry) => entry.target)).toEqual(["frontend", "backend"]);
      expect(pending[0].priority).toBeGreaterThan(pending[1].priority);

      blocker.complete();
      await waitForAsync();
      expect(frontend.builder.build).toHaveBeenCalledWith(
        ["frontend/src/a.ts", "frontend/src/b.ts"],
        expect.any(Object),
      );
      expect(backend.builder.build).not.toHaveBeenCalled();
    });

    it("tracks successes, failures and the smoothed build duration", async () => {
      const frontend = register(0);
      await buildQueue.queueTargetBuild(targets[0]);
      frontend.complete({ duration: 1000 });
      await waitForAsync();
      await buildQueue.queueTargetBuild(targets[0]);
      frontend.fail("compilation failed");
      await waitForAsync();
      expect(buildQueue.getQueueStatus().stats).toEqual({
        totalBuilds: 2,
        successfulBuilds: 1,
        failedBuilds: 1,
        avgWaitTime: 0,
        avgBuildTime: 100,
      });
    });
  });

  describe("Retry Handling", () => {
    it("should retry failed builds up to target maxRetries", async () => {
      const controllable = createControllableMockBuilder("frontend");
      const retryTarget = {
        ...targets[0],
        maxRetries: 2,
        backoffMultiplier: 1,
      };

      buildQueue.registerTarget(retryTarget, controllable.builder);
      await buildQueue.onFileChanged(["frontend/src/app.ts"], [retryTarget]);

      // Fail first attempt
      controllable.fail("First failure");
      await waitForAsync(undefined, { drainAll: false });
      expect(controllable.builder.build).toHaveBeenCalledTimes(1);

      // Fast-forward retry delay (1s base, multiplier 1)
      await waitForAsync(1000);
      expect(controllable.builder.build).toHaveBeenCalledTimes(2);

      // Fail second attempt
      controllable.fail("Second failure");
      await waitForAsync(undefined, { drainAll: false });

      // Advance timers again; second retry should occur (maxRetries counts retries, not attempts)
      await waitForAsync(1000);
      expect(controllable.builder.build).toHaveBeenCalledTimes(3);
    });
  });

  describe("Queue management", () => {
    it.each(["cancel", "clear"])(
      "%s drops pending work without stopping an active build",
      async (action) => {
        config.parallelization = 1;
        const frontend = register(0);
        const backend = register(1);
        await buildQueue.queueTargetBuild(targets[0]);
        await buildQueue.queueTargetBuild(targets[1]);
        await buildQueue.onFileChanged(["frontend/src/app.ts"], targets);
        expect(buildQueue.getQueueStatus().pending).toHaveLength(1);

        if (action === "cancel") {
          expect(buildQueue.cancelPendingBuilds("backend")).toBe(1);
          expect(buildQueue.cancelPendingBuilds("frontend")).toBe(0);
        } else {
          buildQueue.clearQueue();
        }
        expect(buildQueue.getQueueStatus().running).toHaveLength(1);
        frontend.complete();
        await waitForAsync();
        expect(backend.builder.build).not.toHaveBeenCalled();
        expect(frontend.builder.build).toHaveBeenCalledTimes(1);
        expect(buildQueue.getQueueStatus()).toMatchObject({ pending: [], running: [] });
      },
    );

    it("should handle disabled prioritization gracefully", async () => {
      const noPriorityConfig = {
        ...config,
        prioritization: {
          ...config.prioritization,
          enabled: false,
        },
      };

      const noPriorityQueue = new IntelligentBuildQueue(noPriorityConfig, logger, priorityEngine);

      const { builder: mockBuilder } = createControllableMockBuilder("frontend");
      noPriorityQueue.registerTarget(targets[0], mockBuilder);

      await noPriorityQueue.onFileChanged(["frontend/src/app.ts"], [targets[0]]);

      const status = noPriorityQueue.getQueueStatus();
      const totalBuilds = status.pending.length + status.running.length;
      expect(totalBuilds).toBe(1);
    });
  });

  describe("Error Handling", () => {
    it("retries with the current target and builder after a configuration reload", async () => {
      const original = { ...targets[0], maxRetries: 1 };
      const failedBuilder = createMockBuilder("frontend");
      vi.mocked(failedBuilder.build).mockResolvedValue({
        status: "failure",
        targetName: "frontend",
        timestamp: "test",
        error: "old command failed",
      });
      buildQueue.registerTarget(original, failedBuilder);
      await buildQueue.queueTargetBuild(original);
      await vi.advanceTimersByTimeAsync(0);
      const corrected = { ...original, buildCommand: "corrected build" };
      const correctedBuilder = createMockBuilder("frontend");
      vi.mocked(correctedBuilder.build).mockResolvedValue({
        status: "success",
        targetName: "frontend",
        timestamp: "test",
      });
      buildQueue.registerTarget(corrected, correctedBuilder);
      await vi.advanceTimersByTimeAsync(1000);
      expect(failedBuilder.build).toHaveBeenCalledTimes(1);
      expect(correctedBuilder.build).toHaveBeenCalledTimes(1);
    });

    it("does not retry a target that was unregistered during backoff", async () => {
      const target = { ...targets[0], maxRetries: 1 };
      const builder = createMockBuilder("frontend");
      vi.mocked(builder.build).mockResolvedValue({
        status: "failure",
        targetName: "frontend",
        timestamp: "test",
        error: "failed",
      });
      buildQueue.registerTarget(target, builder);
      await buildQueue.queueTargetBuild(target);
      await vi.advanceTimersByTimeAsync(0);
      buildQueue.unregisterTarget(target.name);
      await vi.advanceTimersByTimeAsync(1000);
      expect(builder.build).toHaveBeenCalledTimes(1);
    });

    it("does not transfer a removed target's retry to a new registration with the same name", async () => {
      const target = { ...targets[0], maxRetries: 1 };
      const builder = createMockBuilder("frontend");
      vi.mocked(builder.build).mockResolvedValue({
        status: "failure",
        targetName: "frontend",
        timestamp: "test",
        error: "failed",
      });
      buildQueue.registerTarget(target, builder);
      await buildQueue.queueTargetBuild(target);
      await vi.advanceTimersByTimeAsync(0);
      buildQueue.unregisterTarget(target.name);
      const replacement = createMockBuilder("frontend");
      buildQueue.registerTarget({ ...target }, replacement);
      await vi.advanceTimersByTimeAsync(1000);
      expect(replacement.build).not.toHaveBeenCalled();
    });

    it("keeps retry ownership when a completion callback removes and re-adds a target", async () => {
      const target = { ...targets[0], maxRetries: 1 };
      const original = createMockBuilder("frontend");
      const replacement = createMockBuilder("frontend");
      vi.mocked(original.build).mockResolvedValue({
        status: "failure",
        targetName: "frontend",
        timestamp: "test",
        error: "failed",
      });
      const queue = new IntelligentBuildQueue(config, logger, priorityEngine, undefined, () => {
        queue.unregisterTarget(target.name);
        queue.registerTarget({ ...target }, replacement);
      });
      queue.registerTarget(target, original);
      await queue.queueTargetBuild(target);
      await vi.advanceTimersByTimeAsync(1000);
      expect(replacement.build).not.toHaveBeenCalled();
    });

    it("should handle missing builders gracefully", async () => {
      // Don't register any builders
      await buildQueue.onFileChanged(["frontend/src/app.ts"], [targets[0]]);

      const status = buildQueue.getQueueStatus();
      expect(status.pending).toHaveLength(0);
      expect(logger.error).toHaveBeenCalledWith("No builder registered for target: frontend");
    });

    it("should handle build errors gracefully", async () => {
      const mockBuilder = createMockBuilder("frontend");

      // Make builder throw an error
      vi.mocked(mockBuilder.build).mockRejectedValue(new Error("Build crashed"));

      buildQueue.registerTarget(targets[0], mockBuilder);

      await buildQueue.onFileChanged(["frontend/src/app.ts"], [targets[0]]);

      await waitForAsync(100);

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining("Build failed for frontend"),
      );
    });

    it("does not enqueue work without targets", async () => {
      await buildQueue.onFileChanged(["some/file.ts"], []);
      expect(buildQueue.getQueueStatus()).toMatchObject({ pending: [], running: [] });
    });

    it.each([{ files: [] }, { files: [""] }])(
      "falls back to supplied targets for unmatched files %#",
      async ({ files }) => {
        const frontend = register(0);
        await buildQueue.onFileChanged(files, [targets[0]]);
        expect(frontend.builder.build).toHaveBeenCalledWith(files, expect.any(Object));
      },
    );
  });
});
