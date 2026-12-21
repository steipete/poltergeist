import type { BaseBuilder } from "./builders/index.js";
import { outputForBuild } from "./core/build-context.js";
import type { Logger } from "./logger.js";
import type { BuildNotifier } from "./notifier.js";
import type { PriorityEngine } from "./priority-engine.js";
import type { BuildRequest, BuildSchedulingConfig, BuildStatus, Target } from "./types.js";
import { BuildStatusManager } from "./utils/build-status-manager.js";
import { FileSystemUtils } from "./utils/filesystem.js";

interface QueuedBuild extends BuildRequest {
  builder: BaseBuilder;
  registration: symbol;
  startTime?: number;
  retryCount: number;
}

interface RunningBuild {
  request: QueuedBuild;
  startTime: number;
}

export class IntelligentBuildQueue {
  private config: BuildSchedulingConfig;
  private logger: Logger;
  private priorityEngine: PriorityEngine;
  private notifier?: BuildNotifier;
  private onBuildComplete?: (result: BuildStatus, request: QueuedBuild) => Promise<void> | void;

  private pendingQueue: QueuedBuild[] = [];
  private runningBuilds: Map<string, RunningBuild> = new Map();
  private pendingChangeFiles = new Map<string, Set<string>>();
  private registrations = new Map<
    string,
    {
      target: Target;
      builder: BaseBuilder;
      registration: symbol;
    }
  >();

  private queueStats = {
    totalBuilds: 0,
    successfulBuilds: 0,
    failedBuilds: 0,
    avgWaitTime: 0,
    avgBuildTime: 0,
  };

  constructor(
    config: BuildSchedulingConfig,
    logger: Logger,
    priorityEngine: PriorityEngine,
    notifier?: BuildNotifier,
    onBuildComplete?: (result: BuildStatus, request: QueuedBuild) => Promise<void> | void,
  ) {
    this.config = config;
    this.logger = logger;
    this.priorityEngine = priorityEngine;
    this.notifier = notifier;
    this.onBuildComplete = onBuildComplete;
  }

  public registerTarget(target: Target, builder: BaseBuilder): void {
    // Updates keep outstanding retries. Removing a target ends that registration.
    const registration = this.registrations.get(target.name)?.registration ?? Symbol(target.name);
    this.registrations.set(target.name, { target, builder, registration });
    for (const request of this.pendingQueue) {
      if (request.target.name === target.name) {
        request.target = target;
        request.builder = builder;
      }
    }
    this.logger.debug(`Registered target: ${target.name}`);
  }

  public unregisterTarget(name: string): void {
    this.cancelPendingBuilds(name);
    this.registrations.delete(name);
  }

  public async onFileChanged(files: string[], targets: Target[]): Promise<void> {
    const affectedTargets = new Set<Target>();
    for (const event of this.priorityEngine.recordChange(files, targets)) {
      for (const name of event.affectedTargets) {
        const target = targets.find((candidate) => candidate.name === name);
        if (target) affectedTargets.add(target);
      }
    }

    if (affectedTargets.size === 0) {
      // Fallback: if change matcher can't map files, assume all provided targets were affected.
      for (const target of targets) {
        affectedTargets.add(target);
      }
    }

    this.logger.info(
      `File changes detected: ${files.length} files affected ${affectedTargets.size} targets`,
    );

    for (const target of affectedTargets) {
      await this.scheduleTargetBuild(target, files);
    }

    this.processQueue();
  }

  /**
   * Queue a build without running change-detection (used for initial builds).
   */
  public async queueTargetBuild(target: Target, reason: string = "manual"): Promise<void> {
    await this.scheduleTargetBuild(target, [reason]);
    this.processQueue();
  }

  private async scheduleTargetBuild(target: Target, triggeringFiles: string[]): Promise<void> {
    const targetName = target.name;

    if (this.runningBuilds.has(targetName)) {
      const pending = this.pendingChangeFiles.get(targetName) ?? new Set<string>();
      for (const file of triggeringFiles) pending.add(file);
      this.pendingChangeFiles.set(targetName, pending);
      this.logger.debug(`Target ${targetName} already building, marked for rebuild`);
      return;
    }

    const priority = this.priorityEngine.calculatePriority(target, triggeringFiles);
    const existing = this.pendingQueue.find((req) => req.target.name === targetName);
    if (existing) {
      existing.priority = priority.score;
      existing.triggeringFiles = [...new Set([...existing.triggeringFiles, ...triggeringFiles])];
      existing.timestamp = Date.now();

      this.sortQueue();

      this.logger.debug(
        `Updated existing queue entry for ${targetName} with priority ${priority.score.toFixed(2)}`,
      );
    } else {
      const current = this.registrations.get(targetName);
      if (!current) {
        this.logger.error(`No builder registered for target: ${targetName}`);
        return;
      }

      const request: QueuedBuild = {
        target,
        priority: priority.score,
        timestamp: Date.now(),
        triggeringFiles,
        id: this.generateRequestId(),
        builder: current.builder,
        registration: current.registration,
        retryCount: 0,
      };

      this.pendingQueue.push(request);
      this.sortQueue();

      this.logger.info(
        `Queued build for ${targetName} with priority ${priority.score.toFixed(2)} (queue size: ${this.pendingQueue.length})`,
      );
    }
  }

  /**
   * Processes build queue respecting parallelization limits.
   * Queue is maintained in priority order (highest first).
   * Starts builds until hitting max concurrent limit or queue empty.
   */
  private processQueue(): void {
    while (this.pendingQueue.length > 0 && this.runningBuilds.size < this.config.parallelization) {
      const requestIndex = this.pendingQueue.findIndex((request) => this.canStartBuild(request));
      if (requestIndex === -1) break;

      const [request] = this.pendingQueue.splice(requestIndex, 1);
      this.startBuild(request);
    }
  }

  private canStartBuild(request: QueuedBuild): boolean {
    if (!this.isCMakeTarget(request.target)) return true;

    // Every CMake target in a project writes through the same generated build tree.
    // Separate cmake --build processes can otherwise corrupt shared outputs.
    return !Array.from(this.runningBuilds.values()).some((build) =>
      this.isCMakeTarget(build.request.target),
    );
  }

  private isCMakeTarget(target: Target): boolean {
    return (
      target.type === "cmake-executable" ||
      target.type === "cmake-library" ||
      target.type === "cmake-custom"
    );
  }

  private async startBuild(request: QueuedBuild): Promise<void> {
    const targetName = request.target.name;
    const startTime = Date.now();

    if (process.env.DEBUG_WAITS) {
      // eslint-disable-next-line no-console
      console.log("startBuild", targetName, request.triggeringFiles);
    }

    this.logger.info(`Starting build for ${targetName} (priority: ${request.priority.toFixed(2)})`);

    try {
      const build = this.executeBuild(request);
      this.runningBuilds.set(targetName, { request, startTime });
      await this.handleBuildCompletion(targetName, await build, request);
    } catch (error) {
      this.logger.error(`Build failed for ${targetName}: ${error}`);

      // Create failure status
      const failureResult: BuildStatus = {
        targetName,
        status: "failure",
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
        duration: Date.now() - startTime,
      };

      await this.handleBuildCompletion(targetName, failureResult, request);

      if (this.notifier) {
        const target = this.registrations.get(targetName)?.target;
        const errorMessage = error instanceof Error ? error.message : String(error);
        await this.notifier.notifyBuildFailed(`${targetName} Error`, errorMessage, target?.icon);
      }
    }
  }

  /**
   * Execute the actual build
   */
  private async executeBuild(request: QueuedBuild): Promise<BuildStatus> {
    const { builder, triggeringFiles, target } = request;

    return builder.build(triggeringFiles, {
      captureLogs: true,
      logFile: FileSystemUtils.getLogFilePath(builder.getProjectRoot(), target.name),
    });
  }

  private async handleBuildCompletion(
    targetName: string,
    result: BuildStatus,
    request: QueuedBuild,
  ): Promise<void> {
    this.runningBuilds.delete(targetName);

    this.priorityEngine.recordBuildResult(targetName, result);
    this.updateStats(result);
    await this.onBuildComplete?.(result, request);

    if (this.notifier) {
      const { target, builder } = this.registrations.get(targetName) ?? {};
      if (BuildStatusManager.isSuccess(result)) {
        if (process.env.DEBUG_WAITS) {
          // eslint-disable-next-line no-console
          console.log("notify success", targetName, result);
        }
        const outputInfo = outputForBuild(result, () => builder?.getOutputInfo());
        const message = BuildStatusManager.formatNotificationMessage(result, outputInfo);
        if (process.env.DEBUG_WAITS) {
          // eslint-disable-next-line no-console
          console.log("notify message", message);
        }

        await this.notifier.notifyBuildComplete(`${targetName} Built`, message, target?.icon);
      } else if (BuildStatusManager.isFailure(result)) {
        if (process.env.DEBUG_WAITS) {
          // eslint-disable-next-line no-console
          console.log("notify failure", targetName, result);
        }
        const errorMessage = BuildStatusManager.getErrorMessage(result);
        await this.notifier.notifyBuildFailed(`${targetName} Failed`, errorMessage, target?.icon);
      }
    }

    const pending = this.pendingChangeFiles.get(targetName);
    const current = this.registrations.get(targetName);
    if (pending && current) {
      this.pendingChangeFiles.delete(targetName);
      this.logger.info(`Rescheduling build for ${targetName} due to pending changes`);
      void this.scheduleTargetBuild(current.target, [...pending]);
      this.processQueue();
    }

    if (BuildStatusManager.isFailure(result)) {
      this.tryScheduleRetry(request, result);
    }

    this.logger.info(`Build completed for ${targetName}: ${result.status} (${result.duration}ms)`);

    this.processQueue();
  }

  public getQueueStatus(): {
    pending: { target: string; priority: number; timestamp: number }[];
    running: { target: string; startTime: number; duration: number }[];
    stats: {
      totalBuilds: number;
      successfulBuilds: number;
      failedBuilds: number;
      avgWaitTime: number;
      avgBuildTime: number;
    };
  } {
    const now = Date.now();

    return {
      pending: this.pendingStatus(),
      running: Array.from(this.runningBuilds.values()).map((build) => ({
        target: build.request.target.name,
        startTime: build.startTime,
        duration: now - build.startTime,
      })),
      stats: { ...this.queueStats },
    };
  }

  public getPriorityInfo(): {
    focus: { target: string; percentage: number; multiplier: number }[];
    queue: { target: string; priority: number; timestamp: number }[];
  } {
    return {
      focus: this.priorityEngine.getFocusInfo(),
      queue: this.pendingStatus(),
    };
  }

  private pendingStatus() {
    return this.pendingQueue.map(({ target, priority, timestamp }) => ({
      target: target.name,
      priority,
      timestamp,
    }));
  }

  public cancelPendingBuilds(targetName: string): number {
    const initialLength = this.pendingQueue.length;
    this.pendingQueue = this.pendingQueue.filter((req) => req.target.name !== targetName);
    const cancelled = initialLength - this.pendingQueue.length;
    this.pendingChangeFiles.delete(targetName);

    if (cancelled > 0) {
      this.logger.info(`Cancelled ${cancelled} pending builds for ${targetName}`);
    }

    return cancelled;
  }

  public clearQueue(): void {
    const cancelled = this.pendingQueue.length;
    this.pendingQueue = [];
    this.pendingChangeFiles.clear();

    this.logger.info(`Cleared queue (${cancelled} builds cancelled)`);
  }

  private sortQueue(): void {
    this.pendingQueue.sort((a, b) => b.priority - a.priority);
  }

  private generateRequestId(): string {
    return `build-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  private updateStats(result: BuildStatus): void {
    this.queueStats.totalBuilds++;

    if (BuildStatusManager.isSuccess(result)) {
      this.queueStats.successfulBuilds++;
    } else {
      this.queueStats.failedBuilds++;
    }

    if (result.duration) {
      // Update rolling average using exponential moving average
      // α=0.1 gives 90% weight to historical data, 10% to new measurement
      const alpha = 0.1;
      this.queueStats.avgBuildTime =
        this.queueStats.avgBuildTime * (1 - alpha) + result.duration * alpha;
    }
  }

  private tryScheduleRetry(request: QueuedBuild, result: BuildStatus): void {
    const target = request.target;
    const maxRetries = target.maxRetries ?? 0;
    if (maxRetries <= 0) {
      return;
    }

    if (request.retryCount >= maxRetries) {
      this.logger.warn(
        `Max retries reached for ${target.name} (${request.retryCount}/${maxRetries}), not retrying`,
      );
      return;
    }

    const attemptNumber = request.retryCount + 1;
    const backoffMultiplier = target.backoffMultiplier ?? 2;
    const baseDelay = 1000; // 1 second base
    const delay = Math.min(30000, Math.round(baseDelay * backoffMultiplier ** (attemptNumber - 1)));
    const errorMessage = BuildStatusManager.getErrorMessage(result);

    this.logger.warn(
      `Retrying ${target.name} (attempt ${attemptNumber}/${maxRetries}) in ${delay}ms due to failure${errorMessage ? `: ${errorMessage}` : ""}`,
    );

    const registration = request.registration;
    setTimeout(() => {
      const current = this.registrations.get(target.name);
      if (
        current?.registration !== registration ||
        (current.target.maxRetries ?? 0) < attemptNumber
      ) {
        return;
      }

      const retryRequest: QueuedBuild = {
        ...request,
        target: current.target,
        builder: current.builder,
        id: this.generateRequestId(),
        timestamp: Date.now(),
        retryCount: attemptNumber,
      };
      this.pendingQueue.push(retryRequest);
      this.sortQueue();
      this.logger.info(`Queued retry for ${target.name} (attempt ${attemptNumber}/${maxRetries})`);
      this.processQueue();
    }, delay);
  }
}
