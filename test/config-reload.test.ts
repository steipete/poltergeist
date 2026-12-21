import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Poltergeist } from "../src/poltergeist.js";
import { ConfigurationManager } from "../src/utils/config-manager.js";
import type { PoltergeistConfig } from "../src/types.js";
import { createTestHarness } from "./helpers.js";

const root = "/test/project";
const filename = "poltergeist.config.json";
const configPath = `${root}/${filename}`;
const subscription = "poltergeist_config";

describe("configuration reload", () => {
  let harness: ReturnType<typeof createTestHarness>;
  let app: Poltergeist;

  beforeEach(() => {
    harness = createTestHarness();
  });

  afterEach(async () => {
    await app?.stop();
    vi.restoreAllMocks();
  });

  async function start(path: string | undefined) {
    const { config, logger, deps } = harness;
    app = new Poltergeist(config, root, logger, deps, path);
    await app.start(undefined, { waitForInitialBuilds: false });
    return vi
      .mocked(harness.watchmanClient.subscribe)
      .mock.calls.find(([, name]) => name === subscription);
  }

  function apply(next: PoltergeistConfig) {
    const changes = app.detectConfigChanges(harness.config, next);
    return app.applyConfigChanges(next, changes);
  }

  it("skips config watching without a path", async () => {
    expect(await start(undefined)).toBeUndefined();
    expect(harness.watchmanClient.subscribe).toHaveBeenCalledTimes(1);
  });

  it("reloads the subscribed file and registers the additional target", async () => {
    const { config, builderFactory, stateManager, logger } = harness;
    const added = { ...config.targets[0], name: "added", watchPaths: ["src/**/*.js"] };
    const load = vi.spyOn(ConfigurationManager, "loadConfigFromPath").mockResolvedValue({
      ...config,
      targets: [...config.targets, added],
    });
    const call = await start(configPath);
    expect(call?.[2].expression).toEqual(["name", filename, "wholename"]);
    await call?.[3]([{ name: filename, exists: true }]);
    expect(load).toHaveBeenCalledWith(configPath);
    expect(builderFactory.createBuilder).toHaveBeenCalledWith(added, root, logger, stateManager);
    expect(stateManager.initializeState).toHaveBeenCalledWith(added);
    expect(logger.info).toHaveBeenCalledWith("✅ Configuration reloaded successfully");
    expect(await app.getStatus()).toHaveProperty("added");
  });

  it.each([
    { name: "other.json", exists: true },
    { name: filename, exists: false },
  ])("ignores $name with exists=$exists", async (file) => {
    const load = vi.spyOn(ConfigurationManager, "loadConfigFromPath");
    const call = await start(configPath);
    expect(call).toBeDefined();
    await call?.[3]([file]);
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps watching after a config read fails", async () => {
    const load = vi
      .spyOn(ConfigurationManager, "loadConfigFromPath")
      .mockRejectedValueOnce(new Error("Invalid config"))
      .mockResolvedValueOnce(harness.config);
    const call = await start(configPath);
    const edit = [{ name: filename, exists: true }];
    await call?.[3](edit);
    expect(harness.logger.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to reload configuration: Invalid config"),
    );
    await call?.[3](edit);
    expect(load).toHaveBeenCalledTimes(2);
    expect(harness.logger.info).toHaveBeenCalledWith("✅ Configuration reloaded successfully");
  });

  it("continues with the next target if a builder cannot be created", async () => {
    await start(configPath);
    const { config, builderFactory, logger } = harness;
    vi.mocked(builderFactory.createBuilder).mockImplementationOnce(() => {
      throw new Error("Invalid builder");
    });
    const failing = { ...config.targets[0], name: "failing" };
    const working = { ...config.targets[0], name: "working" };
    await apply({ ...config, targets: [...config.targets, failing, working] });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to add target failing: Invalid builder"),
    );
    expect(builderFactory.builders.has("working")).toBe(true);
  });

  it("stops removed targets and unsubscribes their watches", async () => {
    await start(configPath);
    const { config, builderFactory, watchmanClient } = harness;
    const builder = builderFactory.builders.get("test-target");
    const changes = app.detectConfigChanges(config, { ...config, targets: [] });
    expect(changes.targetsRemoved).toEqual(["test-target"]);
    await app.applyConfigChanges({ ...config, targets: [] }, changes);
    expect(builder?.stop).toHaveBeenCalled();
    expect(watchmanClient.unsubscribe).toHaveBeenCalledTimes(1);
    expect((await app.getStatus())["test-target"]).toEqual({
      status: "not running",
      enabled: true,
      type: "executable",
    });
  });

  it("reapplies Watchman settings and refreshes target subscriptions", async () => {
    await start(configPath);
    const { config, deps, watchmanClient } = harness;
    if (!config.watchman) throw new Error("Missing Watchman fixture");
    const next = { ...config, watchman: { ...config.watchman, settlingDelay: 2000 } };
    expect(app.detectConfigChanges(config, next)).toMatchObject({
      watchmanChanged: true,
      notificationsChanged: false,
      buildSchedulingChanged: false,
    });
    vi.clearAllMocks();
    await apply(next);
    expect(deps.watchmanConfigManager?.ensureConfigUpToDate).toHaveBeenCalledWith(next);
    expect(watchmanClient.subscribe).toHaveBeenCalledTimes(1);
    expect(deps.watchmanConfigManager?.createExclusionExpressions).toHaveBeenCalledWith(next);
  });

  it("refreshes scheduling and notification options without replacing builders", async () => {
    await start(configPath);
    const { config, builderFactory } = harness;
    const next = {
      ...config,
      notifications: { enabled: true },
      buildScheduling: {
        parallelization: 4,
        prioritization: {
          enabled: false,
          focusDetectionWindow: 600000,
          priorityDecayTime: 3600000,
          buildTimeoutMultiplier: 3,
        },
      },
    };
    expect(app.detectConfigChanges(config, next)).toMatchObject({
      watchmanChanged: false,
      notificationsChanged: true,
      buildSchedulingChanged: true,
    });
    await apply(next);
    expect(builderFactory.createBuilder).toHaveBeenCalledTimes(1);
  });

  it("keeps the target subscription if watching the config fails", async () => {
    vi.mocked(harness.watchmanClient.subscribe).mockImplementation(async (_, name) => {
      if (name === subscription) throw new Error("subscription failed");
    });
    await start(configPath);
    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Failed to watch config file"),
    );
    expect(harness.watchmanClient.subscribe).toHaveBeenCalledTimes(2);
  });
});
