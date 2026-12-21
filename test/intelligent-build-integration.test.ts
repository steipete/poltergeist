import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Poltergeist } from "../src/poltergeist.js";
import type { BuildSchedulingConfig, Target } from "../src/types.js";
import { createTestHarness, simulateFileChange } from "./helpers.js";

function scheduling(parallelization: number, enabled = true): BuildSchedulingConfig {
  return {
    parallelization,
    prioritization: {
      enabled,
      focusDetectionWindow: 300000,
      priorityDecayTime: 1800000,
      buildTimeoutMultiplier: 2,
    },
  };
}

describe("target scheduling through Watchman", () => {
  let watcher: Poltergeist;
  beforeEach(() => vi.stubEnv("ENABLE_QUEUE_FOR_TESTS", "1"));
  afterEach(async () => {
    try {
      await watcher.stop();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  async function start(
    names: string[],
    buildScheduling?: BuildSchedulingConfig,
    waitForInitialBuilds = false,
  ) {
    const targets: Target[] = names.map((name) => ({
      name,
      type: "executable",
      enabled: true,
      buildCommand: `echo ${name}`,
      outputPath: `./dist/${name}`,
      watchPaths: [`${name}/**/*.ts`],
      settlingDelay: 20,
      debounceInterval: 20,
    }));
    const harness = createTestHarness({ targets, buildScheduling });
    watcher = new Poltergeist(harness.config, "/test/project", harness.logger, harness.deps);
    await watcher.start(undefined, { waitForInitialBuilds });
    const builds = names.map((name) => {
      const builder = harness.builderFactory.builders.get(name);
      if (!builder) throw new Error(`Missing builder for ${name}`);
      return vi.mocked(builder.build).mockResolvedValue({
        status: "success",
        targetName: name,
        timestamp: new Date().toISOString(),
        duration: 20,
      });
    });
    function change(index: number, ...files: string[]) {
      simulateFileChange(
        harness.watchmanClient,
        files.map((file) => `${names[index]}/${file}.ts`),
        index,
      );
    }
    return { builds, change, notifier: harness.deps.notifier };
  }

  it("enables the queue with two slots by default", async () => {
    const { builds } = await start(["app"], undefined, true);
    expect(builds[0]).toHaveBeenCalledOnce();
    expect((await watcher.getStatus())._buildQueue).toMatchObject({
      enabled: true,
      config: scheduling(2),
      queue: { running: [], pending: [], stats: { totalBuilds: 1, successfulBuilds: 1 } },
      priority: { focus: [], queue: [] },
    });
  });

  it("builds directly when prioritization is disabled", async () => {
    const { builds, change } = await start(["app"], scheduling(1, false));
    expect((await watcher.getStatus())._buildQueue).toEqual({
      enabled: false,
      config: scheduling(1, false),
    });
    change(0, "main");
    await vi.waitFor(() => expect(builds[0]).toHaveBeenCalledOnce());
    expect(builds[0].mock.calls[0][0]).toEqual(["app/main.ts"]);
  });

  it("keeps the third build pending until one of two active builds completes", async () => {
    const { builds, change } = await start(["web", "api", "worker"], scheduling(2));
    const blockers = builds.map(() => Promise.withResolvers<void>());
    for (const [index, build] of builds.entries()) {
      build.mockImplementationOnce(async () => {
        await blockers[index].promise;
        return { status: "success", timestamp: new Date().toISOString(), duration: 30 };
      });
    }
    try {
      change(0, "client");
      change(1, "server");
      await vi.waitFor(() => {
        expect(builds[0]).toHaveBeenCalledOnce();
        expect(builds[1]).toHaveBeenCalledOnce();
      });
      change(2, "tasks");
      await vi.waitFor(async () => {
        expect((await watcher.getStatus())._buildQueue).toMatchObject({
          queue: {
            pending: [{ target: "worker" }],
            running: expect.arrayContaining([
              expect.objectContaining({ target: "web" }),
              expect.objectContaining({ target: "api" }),
            ]),
          },
        });
      });
      expect(builds[2]).not.toHaveBeenCalled();
      blockers[0].resolve();
      await vi.waitFor(() => expect(builds[2]).toHaveBeenCalledOnce());
      expect((await watcher.getStatus())._buildQueue).toMatchObject({
        queue: {
          pending: [],
          running: expect.arrayContaining([
            expect.objectContaining({ target: "api" }),
            expect.objectContaining({ target: "worker" }),
          ]),
        },
      });
    } finally {
      for (const blocker of blockers) blocker.resolve();
    }
    await vi.waitFor(async () => {
      expect((await watcher.getStatus())._buildQueue).toMatchObject({
        queue: { pending: [], running: [] },
      });
    });
  });

  it("attributes focused edits to their target and coalesces duplicate file events", async () => {
    const { builds, change } = await start(["web", "api"], scheduling(1));
    const files = Array.from({ length: 50 }, (_, index) => `file${index}`);
    change(0, ...files);
    change(0, "file1", "file2");
    await vi.waitFor(() => expect(builds[0]).toHaveBeenCalledOnce());
    expect(builds[0].mock.calls[0][0]).toEqual(files.map((file) => `web/${file}.ts`));
    expect(builds[1]).not.toHaveBeenCalled();
    expect((await watcher.getStatus())._buildQueue).toMatchObject({
      priority: {
        focus: expect.arrayContaining([
          expect.objectContaining({ target: "web", percentage: 100 }),
        ]),
      },
    });
  });

  it("notifies once on failure and builds again on the next edit", async () => {
    const { builds, change, notifier } = await start(["app"], scheduling(1));
    builds[0].mockResolvedValueOnce({
      status: "failure",
      timestamp: new Date().toISOString(),
      duration: 10,
      error: "failed",
    });
    change(0, "first");
    await vi.waitFor(() => expect(notifier?.notifyBuildFailed).toHaveBeenCalledOnce());
    change(0, "second");
    await vi.waitFor(() => expect(notifier?.notifyBuildComplete).toHaveBeenCalledOnce());
    expect(builds[0]).toHaveBeenCalledTimes(2);
    expect(notifier?.notifyBuildFailed).toHaveBeenCalledOnce();
  });
});
