import type { IStateManager } from "../interfaces.js";
import type { Logger } from "../logger.js";
import type { BuildNotifier } from "../notifier.js";
import { BuildStatusManager } from "../utils/build-status-manager.js";
import { FileSystemUtils } from "../utils/filesystem.js";
import type { TargetState } from "./target-state.js";
import { outputForBuild, runTargetHooks } from "./build-context.js";

interface BuildCoordinatorDeps {
  projectRoot: string;
  logger: Logger;
  stateManager: IStateManager;
  notifier?: BuildNotifier;
  depsNotifier?: BuildNotifier;
  fallbackNotifier?: BuildNotifier;
}

/**
 * Encapsulates build execution and notifications so Poltergeist stays focused on orchestration.
 */
export class BuildCoordinator {
  private readonly projectRoot: string;
  private readonly logger: Logger;
  private readonly stateManager: IStateManager;
  private readonly notifiers = new Set<BuildNotifier>();
  private readonly lastNotified: Map<string, string> = new Map();

  constructor({
    projectRoot,
    logger,
    stateManager,
    notifier,
    depsNotifier,
    fallbackNotifier,
  }: BuildCoordinatorDeps) {
    this.projectRoot = projectRoot;
    this.logger = logger;
    this.stateManager = stateManager;
    for (const recipient of [notifier, depsNotifier, fallbackNotifier]) {
      if (recipient) this.notifiers.add(recipient);
    }
  }

  public async performInitialBuilds(targetStates: Map<string, TargetState>): Promise<void> {
    await Promise.all(
      Array.from(targetStates.keys(), (name) => this.buildTarget(name, targetStates, true)),
    );
  }

  public async buildTarget(
    targetName: string,
    targetStates: Map<string, TargetState>,
    propagateError = false,
  ): Promise<void> {
    const state = targetStates.get(targetName);
    if (!state) return;
    const requestedTarget = state.target;
    const builder = state.builder;

    const changedFiles = Array.from(state.pendingFiles);
    state.pendingFiles.clear();

    try {
      const buildOptions = {
        captureLogs: true,
        logFile: FileSystemUtils.getLogFilePath(this.projectRoot, state.target.name),
      };
      if (process.env.DEBUG_WAITS) {
        // eslint-disable-next-line no-console
        console.log(`coordinator build start ${targetName}`);
      }
      const status = await builder.build(changedFiles, buildOptions);
      if (targetStates.get(targetName) !== state || state.builder !== builder) return;
      state.lastBuild = status;
      if (process.env.DEBUG_WAITS) {
        // eslint-disable-next-line no-console
        console.log(`coordinator build done ${targetName}`);
      }

      await runTargetHooks(state, status, requestedTarget);

      if (this.notifiers.size > 0) {
        const dedupeKey = BuildStatusManager.isFailure(status)
          ? `failure:${BuildStatusManager.getErrorMessage(status)}`
          : `${status.status}:${status.timestamp}`;
        if (this.lastNotified.get(targetName) === dedupeKey) {
          return;
        }
        if (BuildStatusManager.isSuccess(status)) {
          const outputInfo = outputForBuild(status, () => state.builder.getOutputInfo());
          const message = BuildStatusManager.formatNotificationMessage(status, outputInfo);
          for (const notifier of this.notifiers) {
            await notifier.notifyBuildComplete(`${targetName} Built`, message, state.target.icon);
          }
        } else if (BuildStatusManager.isFailure(status)) {
          const errorMessage = BuildStatusManager.getErrorMessage(status);
          for (const notifier of this.notifiers) {
            await notifier.notifyBuildFailed(
              `${targetName} Failed`,
              errorMessage,
              state.target.icon,
            );
          }
        }
        this.lastNotified.set(targetName, dedupeKey);
      }
    } catch (error) {
      if (targetStates.get(targetName) !== state || state.builder !== builder) return;
      const logMessage = error instanceof Error ? error.toString() : String(error);
      const notifyMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(`Build failed for ${targetName}: ${logMessage}`);

      const failureStatus = BuildStatusManager.createFailureStatus(
        targetName,
        { message: notifyMessage, summary: "Build threw before status update" },
        { duration: 0 },
        { gitHash: "unknown", builder: state.builder.describeBuilder?.() || state.target.type },
      );
      state.lastBuild = failureStatus;
      await this.stateManager.updateBuildStatus(targetName, failureStatus);

      const dedupeKey = `failure:${notifyMessage}`;
      if (this.lastNotified.get(targetName) !== dedupeKey) {
        for (const notifier of this.notifiers) {
          await notifier.notifyBuildFailed(`${targetName} Error`, notifyMessage, state.target.icon);
        }
        this.lastNotified.set(targetName, dedupeKey);
      }

      if (propagateError) {
        throw error instanceof Error ? error : new Error(String(error));
      }
    }
  }
}
