import { existsSync, mkdirSync, readFileSync, unlinkSync } from "fs";
import { join } from "path";
import type { IStateManager } from "./interfaces.js";
import type { Logger } from "./logger.js";
import type { BuildStatus, Target } from "./types.js";
import { writeFileAtomic } from "./utils/atomic-write.js";
import { FileSystemUtils } from "./utils/filesystem.js";
import { type ProcessInfo, ProcessManager } from "./utils/process-manager.js";

// Re-export ProcessInfo for compatibility
export type { ProcessInfo } from "./utils/process-manager.js";
export interface PostBuildResult {
  name: string;
  status: "pending" | "running" | "success" | "failure";
  summary?: string;
  lines?: string[];
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  exitCode?: number;
  formatterError?: string;
  trigger?: "success" | "failure";
}

export interface AppInfo {
  bundleId?: string;
  outputPath?: string;
  iconPath?: string;
}

export interface BuildStatistics {
  successfulBuilds: Array<{ duration: number; timestamp: string }>;
  averageDuration: number;
  minDuration?: number;
  maxDuration?: number;
}

export interface PoltergeistState {
  version: string;
  projectPath: string;
  projectName: string;
  target: string;
  targetType: string;
  configPath: string;

  process: ProcessInfo;
  lastBuild?: BuildStatus;
  appInfo?: AppInfo;
  buildStats?: BuildStatistics;
  lastBuildError?: {
    exitCode: number;
    errorOutput: string[];
    lastOutput: string[];
    command: string;
    timestamp: string;
  };
  postBuildResults?: Record<string, PostBuildResult>;
}

export function isPoltergeistState(value: unknown): value is PoltergeistState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const state = value as Partial<PoltergeistState>;
  return (
    typeof state.version === "string" &&
    typeof state.projectPath === "string" &&
    typeof state.projectName === "string" &&
    typeof state.target === "string" &&
    state.target.length > 0 &&
    typeof state.targetType === "string" &&
    typeof state.configPath === "string" &&
    typeof state.process?.pid === "number" &&
    typeof state.process.hostname === "string" &&
    typeof state.process.isActive === "boolean" &&
    typeof state.process.startTime === "string" &&
    typeof state.process.lastHeartbeat === "string"
  );
}

export class StateManager implements IStateManager {
  private readonly processManager: ProcessManager;
  private readonly states = new Map<string, PoltergeistState>();
  private readonly stateDir: string;

  constructor(
    private readonly projectRoot: string,
    private readonly logger: Logger,
  ) {
    this.stateDir = FileSystemUtils.getStateDirectory();

    this.processManager = new ProcessManager(() => this.updateHeartbeat(), {}, logger);

    if (!existsSync(this.stateDir)) {
      mkdirSync(this.stateDir, { recursive: true });
    }
  }

  private getStateFilePath(targetName: string): string {
    return FileSystemUtils.getStateFilePath(this.projectRoot, targetName);
  }

  private stateForUpdate(targetName: string): PoltergeistState | undefined {
    const state = this.states.get(targetName);
    if (!state) this.logger.error(`No state found for target: ${targetName}`);
    return state;
  }

  public async initializeState(target: Target): Promise<PoltergeistState> {
    const configPath = join(this.projectRoot, ".poltergeist.json");

    const state: PoltergeistState = {
      version: "1.0",
      projectPath: this.projectRoot,
      projectName: this.projectRoot.split("/").pop() || "unknown",
      target: target.name,
      targetType: target.type,
      configPath,

      process: ProcessManager.createProcessInfo(),
    };

    if (target.type === "app-bundle" && "bundleId" in target) {
      state.appInfo = {
        bundleId: target.bundleId,
      };
    } else if (target.type === "executable" && "outputPath" in target) {
      state.appInfo = {
        outputPath: target.outputPath,
      };
    }

    if (target.icon) {
      state.appInfo ??= {};
      state.appInfo.iconPath = target.icon;
    }

    this.states.set(target.name, state);
    await this.writeState(target.name);

    return state;
  }

  public async updateBuildStatus(targetName: string, buildStatus: BuildStatus): Promise<void> {
    const state = this.stateForUpdate(targetName);
    if (!state) return;

    state.lastBuild = buildStatus;

    const duration = buildStatus.duration || buildStatus.buildTime;
    if (buildStatus.status === "success" && duration) {
      state.buildStats ??= { successfulBuilds: [], averageDuration: 0 };
      const history = state.buildStats.successfulBuilds;
      history.push({ duration, timestamp: buildStatus.timestamp });
      if (history.length > 10) state.buildStats.successfulBuilds = history.slice(-10);
      const durations = state.buildStats.successfulBuilds.map((build) => build.duration);
      state.buildStats.averageDuration = Math.round(
        durations.reduce((a, b) => a + b, 0) / durations.length,
      );
      state.buildStats.minDuration = Math.min(...durations);
      state.buildStats.maxDuration = Math.max(...durations);
    }

    await this.writeState(targetName);
  }

  public async updateAppInfo(targetName: string, appInfo: Partial<AppInfo>): Promise<void> {
    const state = this.stateForUpdate(targetName);
    if (!state) return;

    state.appInfo = { ...state.appInfo, ...appInfo };
    await this.writeState(targetName);
  }

  public async updateBuildError(
    targetName: string,
    errorContext: NonNullable<PoltergeistState["lastBuildError"]>,
  ): Promise<void> {
    const state = this.stateForUpdate(targetName);
    if (!state) return;

    state.lastBuildError = errorContext;
    await this.writeState(targetName);
  }

  public async updatePostBuildResult(
    targetName: string,
    hookName: string,
    updates: Partial<PostBuildResult>,
  ): Promise<void> {
    const state = this.stateForUpdate(targetName);
    if (!state) return;

    state.postBuildResults ??= {};

    const existing = state.postBuildResults[hookName] || {
      name: hookName,
      status: "pending",
    };

    state.postBuildResults[hookName] = {
      ...existing,
      ...updates,
      name: hookName,
    };

    await this.writeState(targetName);
  }

  /**
   * Forcefully clear locks and mark processes inactive for a target.
   * Used by manual --force builds to take over from stuck processes.
   */
  public async forceUnlock(targetName: string): Promise<boolean> {
    const stateFile = this.getStateFilePath(targetName);
    const lockFile = stateFile.replace(".state", ".lock");
    let unlocked = false;

    if (existsSync(lockFile)) {
      try {
        unlinkSync(lockFile);
        unlocked = true;
        this.logger.warn(`Force unlocked lock file for ${targetName}`);
      } catch (error) {
        this.logger.error(`Failed to remove lock file for ${targetName}: ${error}`);
      }
    }

    const state = await this.readState(targetName);
    if (state) {
      state.process.isActive = false;
      this.states.set(targetName, state);
      await this.writeState(targetName, false);
      unlocked = true;
      this.logger.warn(`Marked process inactive for ${targetName} due to force unlock`);
    }

    return unlocked;
  }

  private async writeState(targetName: string, updateProcessInfo = true): Promise<void> {
    const state = this.states.get(targetName);
    if (!state) return;

    const stateFile = this.getStateFilePath(targetName);

    try {
      await this.ensureStateDirectory();

      if (updateProcessInfo) {
        state.process = ProcessManager.updateProcessInfo(state.process);
      }

      await writeFileAtomic(stateFile, JSON.stringify(state, null, 2), {
        encoding: "utf8",
        tmpfileCreated: (tmpfile: string) => {
          this.logger.debug(`Created temp file for ${targetName}: ${tmpfile}`);
        },
      });

      this.logger.debug(`State updated for ${targetName}`);
    } catch (error) {
      // Handle Windows ENOENT errors during test cleanup
      if (error instanceof Error && error.message.includes("ENOENT")) {
        // Check if this is a test cleanup race condition
        if (!existsSync(this.stateDir)) {
          this.logger.debug(
            `State directory removed during write for ${targetName}, skipping state write`,
          );
          return; // Skip if directory was cleaned up during write
        }
      }

      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to write state for ${targetName}: ${errorMessage}`);
      this.logger.error(`State directory: ${this.stateDir}, exists: ${existsSync(this.stateDir)}`);
      this.logger.error(`State file: ${stateFile}`);
      throw error;
    }
  }

  /**
   * Ensures state directory exists with Windows-specific retry logic
   */
  private async ensureStateDirectory(): Promise<void> {
    const maxRetries = process.platform === "win32" ? 3 : 1;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        if (!existsSync(this.stateDir)) {
          mkdirSync(this.stateDir, { recursive: true });
        }

        // Double-check directory exists after creation (Windows race condition)
        if (!existsSync(this.stateDir)) {
          throw new Error(`State directory does not exist after creation: ${this.stateDir}`);
        }

        return;
      } catch (error) {
        if (attempt === maxRetries) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 5 * attempt));
      }
    }
  }

  public async readState(targetName: string): Promise<PoltergeistState | null> {
    const stateFile = this.getStateFilePath(targetName);

    try {
      if (!existsSync(stateFile)) {
        return null;
      }

      const data = readFileSync(stateFile, "utf-8");
      const state = JSON.parse(data) as PoltergeistState;

      if (state.process.pid !== process.pid) {
        state.process.isActive = ProcessManager.isProcessAlive(state.process.pid);
      }

      return state;
    } catch (error) {
      this.logger.error(`Failed to read state for ${targetName}: ${error}`);
      return null;
    }
  }

  // An explicit lock takes precedence over process state and heartbeat freshness.
  public async isLocked(targetName: string): Promise<boolean> {
    const lockFile = this.getStateFilePath(targetName).replace(".state", ".lock");
    if (existsSync(lockFile)) {
      try {
        const lockData = JSON.parse(readFileSync(lockFile, "utf-8"));
        if (lockData.pid === process.pid) {
          return false; // Our own lock
        }
        // Check if lock is stale (older than 5 minutes)
        if (lockData.timestamp && Date.now() - lockData.timestamp > 300000) {
          unlinkSync(lockFile);
          return false;
        }
        return true;
      } catch (_error) {
        // Invalid lock file - remove it
        try {
          unlinkSync(lockFile);
        } catch (error) {
          // Another watcher may already have removed the invalid lock.
          if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            this.logger.debug(`Failed to remove invalid lock ${lockFile}: ${error}`);
        }
        return false;
      }
    }

    const state = await this.readState(targetName);
    if (!state || state.process.pid === process.pid || !state.process.isActive) return false;

    // Check heartbeat age - process may have crashed without cleanup
    if (this.processManager.isProcessStale(state.process)) {
      this.logger.info(`Stale state detected for ${targetName}, considering unlocked`);
      return false;
    }

    return true;
  }

  public startHeartbeat(): void {
    this.processManager.startHeartbeat();
  }

  public stopHeartbeat(): void {
    this.processManager.stopHeartbeat();
  }

  protected async updateHeartbeat(): Promise<void> {
    for (const targetName of this.states.keys()) {
      await this.writeState(targetName);
    }
  }

  public async updateState(targetName: string, updates: Partial<PoltergeistState>): Promise<void> {
    const currentState = await this.readState(targetName);
    if (!currentState) {
      throw new Error(`State not found for target: ${targetName}`);
    }

    const updatedState = { ...currentState, ...updates };
    this.states.set(targetName, updatedState);
    await this.writeState(targetName);
  }

  public async discoverStates(): Promise<Record<string, Partial<PoltergeistState>>> {
    const states: Record<string, Partial<PoltergeistState>> = {};

    if (!existsSync(this.stateDir)) {
      return states;
    }

    const files = await import("fs/promises").then((fs) => fs.readdir(this.stateDir));

    for (const file of files) {
      if (file.endsWith(".state")) {
        try {
          const content = readFileSync(join(this.stateDir, file), "utf-8");
          const state: unknown = JSON.parse(content);
          if (!isPoltergeistState(state)) {
            this.logger.debug(`Skipping invalid state file ${file}`);
            continue;
          }
          // Take the target from the state itself. State file names are
          // {projectName}-{pathHash}-{targetName}.state, so splitting on "-"
          // truncates any target whose name contains a hyphen.
          states[state.target] = state;
        } catch (error) {
          this.logger.debug(`Failed to read state file ${file}: ${error}`);
        }
      }
    }

    return states;
  }

  public async cleanup(): Promise<void> {
    this.stopHeartbeat();

    for (const [targetName, state] of this.states.entries()) {
      state.process.isActive = false;
      await this.writeState(targetName, false); // Don't update process info during cleanup
    }
  }

  public async removeState(targetName: string): Promise<void> {
    const stateFile = this.getStateFilePath(targetName);

    try {
      if (existsSync(stateFile)) {
        unlinkSync(stateFile);
      }
      this.states.delete(targetName);
    } catch (error) {
      this.logger.error(`Failed to remove state for ${targetName}: ${error}`);
    }
  }

  public static async listAllStates(): Promise<string[]> {
    const fs = await import("fs/promises");
    const stateDir = FileSystemUtils.getStateDirectory();

    try {
      if (!existsSync(stateDir)) {
        return [];
      }

      const files = await fs.readdir(stateDir);
      return files.filter((f) => f.endsWith(".state"));
    } catch {
      return [];
    }
  }
}
