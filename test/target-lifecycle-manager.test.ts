import { describe, expect, it, vi } from "vitest";
import { TargetLifecycleManager } from "../src/core/target-lifecycle.js";
import type { ExecutableTarget } from "../src/types.js";
import { createTestHarness } from "./helpers.js";

function fixture() {
  const { logger, builderFactory, stateManager } = createTestHarness();
  const manager = new TargetLifecycleManager({
    projectRoot: "/project",
    logger,
    builderFactory,
    stateManager,
  });
  const target: ExecutableTarget = {
    name: "app",
    type: "executable",
    enabled: true,
    buildCommand: "echo ok",
    outputPath: "./dist",
    watchPaths: ["src/**/*.ts"],
    postBuild: [{ name: "check", command: "echo ok" }],
  };
  return { manager, target, stateManager, builderFactory };
}

describe("TargetLifecycleManager", () => {
  it.each(["initTargets", "addTarget"] as const)(
    "%s registers the same builder with the queue and the target runners",
    async (operation) => {
      const { manager, target, stateManager, builderFactory } = fixture();
      const queue = { registerTarget: vi.fn() };
      if (operation === "initTargets") await manager.initTargets([target], queue);
      else await manager.addTarget(target, queue);

      const state = manager.getTargetStates().get(target.name);
      expect(state?.runner).toBeDefined();
      expect(state?.postBuildRunner).toBeDefined();
      expect(state?.builder).toBe(builderFactory.builders.get(target.name));
      expect(queue.registerTarget).toHaveBeenCalledWith(target, state?.builder);
      expect(stateManager.initializeState).toHaveBeenCalledWith(target);
    },
  );

  it("removes targets and cleans state", async () => {
    const { manager, target, stateManager } = fixture();
    await manager.initTargets([target]);
    await manager.removeTargets([target.name]);
    expect(stateManager.removeState).toHaveBeenCalledWith(target.name);
    expect(manager.getTargetStates().has(target.name)).toBe(false);
  });
});
