import type { IntelligentBuildQueue } from "../build-queue.js";
import type { IBuilderFactory, IStateManager } from "../interfaces.js";
import type { Logger } from "../logger.js";
import { PostBuildRunner } from "../post-build/post-build-runner.js";
import { ExecutableRunner } from "../runners/executable-runner.js";
import type { Target } from "../types.js";
import { BuildStatusManager } from "../utils/build-status-manager.js";
import { expandGlobPatterns } from "../utils/glob-utils.js";
import type { TargetState } from "./target-state.js";
import { completeCleanup, stopAllTargets, stopTargetResources } from "./target-cleanup.js";

type TargetRegistry = Pick<IntelligentBuildQueue, "registerTarget">;

interface TargetLifecycleDeps {
  projectRoot: string;
  logger: Logger;
  stateManager: IStateManager;
  builderFactory: IBuilderFactory;
}

export class TargetLifecycleManager {
  private readonly projectRoot: string;
  private readonly logger: Logger;
  private readonly stateManager: IStateManager;
  private readonly builderFactory: IBuilderFactory;
  private readonly targetStates: Map<string, TargetState> = new Map();

  constructor(deps: TargetLifecycleDeps) {
    this.projectRoot = deps.projectRoot;
    this.logger = deps.logger;
    this.stateManager = deps.stateManager;
    this.builderFactory = deps.builderFactory;
  }

  public getTargetStates(): Map<string, TargetState> {
    return this.targetStates;
  }

  public async initTargets(targets: Target[], buildQueue?: TargetRegistry): Promise<void> {
    for (const target of targets) {
      if (target.watchPaths?.length) {
        target.watchPaths = expandGlobPatterns(target.watchPaths);
      }
      const builder = this.builderFactory.createBuilder(
        target,
        this.projectRoot,
        this.logger,
        this.stateManager,
      );

      await this.stateManager.initializeState(target);

      try {
        await builder.validate();
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        const failureStatus = BuildStatusManager.createFailureStatus(
          target.name,
          { message: errorMessage, summary: "Validation failed", type: "configuration" },
          { duration: 0 },
          { gitHash: "validation", builder: builder.describeBuilder?.() || target.type },
        );
        await this.stateManager.updateBuildStatus(target.name, failureStatus);
        this.logger.error(`[${target.name}] Validation failed: ${errorMessage}`);
        throw new Error(errorMessage);
      }

      this.registerTarget(target, builder, buildQueue);
    }
  }

  public async addTarget(target: Target, buildQueue?: TargetRegistry): Promise<void> {
    if (target.type !== "executable") {
      this.logger.info(`ℹ️ Skipping non-executable target addition: ${target.name}`);
      return;
    }
    this.logger.info(`➕ Adding target: ${target.name}`);
    const builder = this.builderFactory.createBuilder(
      target,
      this.projectRoot,
      this.logger,
      this.stateManager,
    );
    this.registerTarget(target, builder, buildQueue);
    await this.stateManager.initializeState(target);
  }

  private registerTarget(
    target: Target,
    builder: TargetState["builder"],
    buildQueue?: TargetRegistry,
  ): void {
    this.targetStates.set(target.name, {
      target,
      builder,
      watching: false,
      pendingFiles: new Set(),
      runner: this.createRunner(target),
      postBuildRunner: this.createPostBuildRunner(target),
    });
    buildQueue?.registerTarget(target, builder);
  }

  private createRunner(target: Target): ExecutableRunner | undefined {
    if (target.type !== "executable") return undefined;
    return new ExecutableRunner(target, { projectRoot: this.projectRoot, logger: this.logger });
  }

  private createPostBuildRunner(target: Target): PostBuildRunner | undefined {
    if (!target.postBuild?.length) return undefined;
    return new PostBuildRunner({
      targetName: target.name,
      hooks: target.postBuild,
      projectRoot: this.projectRoot,
      stateManager: this.stateManager,
      logger: this.logger,
    });
  }

  public async updateTargets(
    modifications: Array<{ name: string; newTarget: Target }>,
    buildQueue?: TargetRegistry,
  ): Promise<void> {
    for (const mod of modifications) {
      const previous = this.targetStates.get(mod.name);
      const typeChanged = previous && previous.target.type !== mod.newTarget.type;
      const hooksChanged =
        JSON.stringify(previous?.target.postBuild ?? []) !==
        JSON.stringify(mod.newTarget.postBuild ?? []);
      if (mod.newTarget.type !== "executable" && !typeChanged) {
        this.logger.info(`ℹ️ Skipping non-executable target update: ${mod.name}`);
        continue;
      }
      this.logger.info(`♻️ Updating target: ${mod.name}`);
      const builder =
        previous?.builder && !typeChanged
          ? previous.builder
          : this.builderFactory.createBuilder(
              mod.newTarget,
              this.projectRoot,
              this.logger,
              this.stateManager,
            );
      if (typeChanged) await builder.validate();
      const runner = (!typeChanged && previous?.runner) || this.createRunner(mod.newTarget);
      const postBuildRunner =
        typeChanged || hooksChanged
          ? this.createPostBuildRunner(mod.newTarget)
          : previous?.postBuildRunner;
      if (typeChanged) {
        await stopTargetResources(previous);
      } else {
        if (hooksChanged) await previous?.postBuildRunner?.stop();
        previous?.builder.updateTarget(mod.newTarget);
        if (mod.newTarget.type === "executable") {
          await previous?.runner?.updateTarget(mod.newTarget);
        }
      }
      const updatedState = {
        target: mod.newTarget,
        builder,
        watching: previous?.watching ?? false,
        pendingFiles: previous?.pendingFiles ?? new Set(),
        runner,
        postBuildRunner,
      };
      this.targetStates.set(mod.name, Object.assign(previous ?? {}, updatedState));

      buildQueue?.registerTarget(mod.newTarget, builder);
    }
  }

  public async removeTargets(
    names: string[],
    buildQueue?: Pick<IntelligentBuildQueue, "unregisterTarget">,
  ): Promise<void> {
    for (const name of names) {
      try {
        this.logger.info(`➖ Removing target: ${name}`);
        const state = this.targetStates.get(name);
        await completeCleanup(
          [
            () => {
              buildQueue?.unregisterTarget(name);
            },
            () => (state ? stopTargetResources(state) : undefined),
            () => {
              this.targetStates.delete(name);
            },
            () => this.stateManager.removeState(name),
          ],
          `Failed to remove target ${name}`,
        );
      } catch (error) {
        this.logger.error(
          `❌ Failed to remove target ${name}: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  public async stopTargets(targetName?: string): Promise<void> {
    if (targetName) {
      const state = this.targetStates.get(targetName);
      if (state) {
        await completeCleanup(
          [
            () => stopTargetResources(state),
            () => {
              this.targetStates.delete(targetName);
            },
            () => this.stateManager.removeState(targetName),
          ],
          `Failed to stop target ${targetName}`,
        );
      }
      return;
    }

    await completeCleanup(
      [() => stopAllTargets(this.targetStates), () => this.stateManager.cleanup()],
      "Target shutdown cleanup failed",
    );
  }
}
