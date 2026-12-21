// Priority Scoring Engine for Intelligent Build Scheduling

import type { Logger } from "./logger.js";
import type {
  BuildSchedulingConfig,
  BuildStatus,
  ChangeEvent,
  Target,
  TargetPriority,
} from "./types.js";
import { BuildStatusManager } from "./utils/build-status-manager.js";
import picomatch from "./utils/glob-matcher.js";

export class PriorityEngine {
  private config: BuildSchedulingConfig;
  private logger: Logger;
  private changeHistory: ChangeEvent[] = [];
  private targetMetrics: Map<
    string,
    {
      buildTimes: number[];
      buildSuccesses: number;
      buildAttempts: number;
    }
  > = new Map();

  constructor(config: BuildSchedulingConfig, logger: Logger) {
    this.config = config;
    this.logger = logger;
  }

  public calculatePriority(target: Target, affectedFiles: string[]): TargetPriority {
    const now = Date.now();
    const focusWindow = this.config.prioritization.focusDetectionWindow;
    const recentHistory = this.getRecentHistory(focusWindow);

    const targetChanges = this.getTargetChanges(target.name, recentHistory);
    const directChanges = targetChanges.filter((c) => c.changeType === "direct");

    const lastDirectChange =
      directChanges.length > 0 ? Math.max(...directChanges.map((c) => c.timestamp)) : 0;
    const directChangeFrequency = directChanges.length;
    const focusMultiplier = this.calculateFocusMultiplier(target.name, recentHistory);
    const avgBuildTime = this.getAverageBuildTime(target.name);
    const successRate = this.getBuildSuccessRate(target.name);

    const base = this.calculateBaseScore(
      directChangeFrequency,
      lastDirectChange,
      affectedFiles.length,
      now,
    );
    let score = base * focusMultiplier * (0.5 + successRate * 0.5);

    if (this.config.parallelization === 1 && avgBuildTime > 30000) {
      score *= 0.8;
      this.logger.debug(`Applied build time penalty to ${target.name}: ${avgBuildTime}ms > 30s`);
    }

    const priority: TargetPriority = {
      target: target.name,
      score,
      lastDirectChange,
      directChangeFrequency,
      focusMultiplier,
      avgBuildTime,
      successRate,
      recentChanges: targetChanges,
    };

    this.logger.debug(
      `Priority for ${target.name}: ${score.toFixed(2)} (focus: ${focusMultiplier.toFixed(2)}x, success: ${(successRate * 100).toFixed(1)}%)`,
    );

    return priority;
  }

  /**
   * Record a file change event
   */
  public recordChange(files: string[], targets: Target[]): ChangeEvent[] {
    const now = Date.now();
    const events: ChangeEvent[] = [];

    if (targets.length === 0) {
      this.logger.debug("No targets provided, skipping change recording");
      return events;
    }

    for (const file of files) {
      if (!file || file.trim().length === 0 || file.includes("//")) {
        this.logger.debug(`Skipping malformed file path: "${file}"`);
        continue;
      }

      const affectedTargets = this.getAffectedTargets(file, targets);

      if (affectedTargets.length === 0) {
        this.logger.debug(`File ${file} doesn't affect any targets, skipping`);
        continue;
      }

      const changeType = this.classifyChange(file, affectedTargets);

      const event: ChangeEvent = {
        file: file.trim(),
        timestamp: now,
        affectedTargets: affectedTargets.map((t) => t.name),
        changeType,
        impactWeight: { direct: 1, shared: 0.7, generated: 0.3 }[changeType],
      };

      events.push(event);
      this.changeHistory.push(event);
    }

    this.cleanOldHistory();

    this.logger.debug(`Recorded ${events.length} change events`);
    return events;
  }

  /**
   * Record build completion for metrics
   */
  public recordBuildResult(targetName: string, buildStatus: BuildStatus): void {
    let metrics = this.targetMetrics.get(targetName);
    if (!metrics) {
      metrics = { buildTimes: [], buildSuccesses: 0, buildAttempts: 0 };
      this.targetMetrics.set(targetName, metrics);
    }

    if (buildStatus.duration) {
      metrics.buildTimes.push(buildStatus.duration);
      // Keep only last 10 build times
      if (metrics.buildTimes.length > 10) {
        metrics.buildTimes.shift();
      }
    }

    metrics.buildAttempts++;
    if (BuildStatusManager.isSuccess(buildStatus)) {
      metrics.buildSuccesses++;
    }

    // Keep rolling window of last 20 attempts
    if (metrics.buildAttempts > 20) {
      const ratio = metrics.buildSuccesses / metrics.buildAttempts;
      metrics.buildAttempts = 20;
      metrics.buildSuccesses = Math.round(ratio * 20);
    }
  }

  /**
   * Get focus pattern information for debugging
   */
  public getFocusInfo(): { target: string; percentage: number; multiplier: number }[] {
    const recentHistory = this.getRecentHistory(this.config.prioritization.focusDetectionWindow);
    const targets = new Set(recentHistory.flatMap((h) => h.affectedTargets));

    return Array.from(targets)
      .map((target) => {
        const targetChanges = this.getTargetChanges(target, recentHistory);
        const percentage = (targetChanges.length / recentHistory.length) * 100;
        const multiplier = this.calculateFocusMultiplier(target, recentHistory);

        return { target, percentage, multiplier };
      })
      .sort((a, b) => b.percentage - a.percentage);
  }

  // Decay history and recency, but give the current trigger its full weight.
  private calculateBaseScore(
    count: number,
    lastChange: number,
    fileCount: number,
    now: number,
  ): number {
    if (!count) return fileCount * 25;
    const decay = Math.exp(-(now - lastChange) / this.config.prioritization.priorityDecayTime);
    return count * 100 * decay + 50 * decay + fileCount * 25;
  }

  private calculateFocusMultiplier(targetName: string, recentHistory: ChangeEvent[]): number {
    if (recentHistory.length === 0) return 1.0;

    // Apply decay filtering for focus calculation too
    const now = Date.now();
    const decayTime = this.config.prioritization.priorityDecayTime;
    const validHistory = recentHistory.filter((event) => {
      const ageMs = now - event.timestamp;
      return ageMs <= decayTime; // Use same decay time for focus calculation
    });

    if (validHistory.length === 0) return 1.0;

    const targetChanges = this.getTargetChanges(targetName, validHistory);
    const percentage = (targetChanges.length / validHistory.length) * 100;

    if (percentage >= 80) return 2.0; // Strong focus
    if (percentage >= 50) return 1.5; // Moderate focus
    if (percentage >= 30) return 1.2; // Weak focus
    return 1.0; // No focus
  }

  private getAffectedTargets(file: string, targets: Target[]): Target[] {
    return targets.filter((target) =>
      target.watchPaths.some((pattern) => picomatch(pattern)(file)),
    );
  }

  private classifyChange(
    file: string,
    affectedTargets: Target[],
  ): "direct" | "shared" | "generated" {
    if (
      file.includes("Version.swift") ||
      file.includes(".generated.") ||
      file.includes("/build/") ||
      file.includes("/.build/")
    ) {
      return "generated";
    }

    return affectedTargets.length === 1 ? "direct" : "shared";
  }

  private getTargetChanges(targetName: string, history: ChangeEvent[]): ChangeEvent[] {
    return history.filter((event) => event.affectedTargets.includes(targetName));
  }

  private getRecentHistory(windowMs: number): ChangeEvent[] {
    const cutoff = Date.now() - windowMs;
    return this.changeHistory.filter((event) => event.timestamp > cutoff);
  }

  private getAverageBuildTime(targetName: string): number {
    const metrics = this.targetMetrics.get(targetName);
    if (!metrics || metrics.buildTimes.length === 0) {
      return 0;
    }

    const sum = metrics.buildTimes.reduce((a, b) => a + b, 0);
    return sum / metrics.buildTimes.length;
  }

  private getBuildSuccessRate(targetName: string): number {
    const metrics = this.targetMetrics.get(targetName);
    if (!metrics || metrics.buildAttempts === 0) {
      return 1.0; // Assume success for unknown targets
    }

    return metrics.buildSuccesses / metrics.buildAttempts;
  }

  private cleanOldHistory(): void {
    this.changeHistory = this.getRecentHistory(this.config.prioritization.priorityDecayTime);
  }
}
