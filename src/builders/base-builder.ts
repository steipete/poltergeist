import { type ChildProcess, execFile, execSync, spawn } from "child_process";
import { createWriteStream, mkdirSync, type WriteStream } from "fs";
import { dirname } from "path";
import { AsyncLocalStorage } from "node:async_hooks";
import { recordBuildOutput, recordBuildTarget } from "../core/build-context.js";
import type { Logger } from "../logger.js";
import type { StateManager } from "../state.js";
import type { BuildProgress, BuildStatus, Target } from "../types.js";
import { stripAnsi } from "../utils/ansi.js";
import { BuildStatusManager } from "../utils/build-status-manager.js";

// Vitest prints aggregates like "Tests 2 failed | 5 passed | 7 total"
export const parseVitestProgressLine = (line: string): BuildProgress | null => {
  if (!/Test(s)?\s/i.test(line)) return null;
  const numbers = line.match(/\d+/g);
  if (!numbers || numbers.length < 2) return null;
  const total = Number.parseInt(numbers[numbers.length - 1] ?? "", 10);
  if (!Number.isFinite(total) || total <= 0) return null;
  const current = numbers
    .slice(0, -1)
    .map((n) => Number.parseInt(n, 10))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .reduce((sum, n) => sum + n, 0);
  if (!Number.isFinite(current) || current <= 0) return null;
  const percent = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
  return {
    current,
    total,
    percent,
    label: "Vitest",
    updatedAt: new Date().toISOString(),
  };
};

export interface BuildOptions {
  captureLogs?: boolean;
  logFile?: string;
  force?: boolean;
  onLock?: () => void;
}

export abstract class BaseBuilder<T extends Target = Target> {
  private configuredTarget: T;
  private readonly buildContext = new AsyncLocalStorage<T>();
  protected get target(): T {
    return this.buildContext.getStore() ?? this.configuredTarget;
  }
  protected set target(target: T) {
    this.configuredTarget = target;
  }
  protected projectRoot: string;
  protected logger: Logger;
  protected stateManager: StateManager;
  protected currentProcess?: ChildProcess;

  constructor(target: T, projectRoot: string, logger: Logger, stateManager: StateManager) {
    this.configuredTarget = target;
    this.projectRoot = projectRoot;
    this.logger = logger;
    this.stateManager = stateManager;
  }

  public getProjectRoot(): string {
    return this.projectRoot;
  }

  public async build(changedFiles: string[], options: BuildOptions = {}): Promise<BuildStatus> {
    const target = this.configuredTarget;
    return this.buildContext.run(target, async () => {
      return recordBuildTarget(await this.buildCurrentTarget(changedFiles, options), target);
    });
  }

  public updateTarget(target: T): void {
    this.configuredTarget = target;
  }

  private async buildCurrentTarget(
    changedFiles: string[],
    options: BuildOptions,
  ): Promise<BuildStatus> {
    const fileListText = this.formatChangedFiles(changedFiles);
    this.logger.info(
      `[${this.target.name}] Building with ${changedFiles.length} changed file(s)${fileListText}`,
    );

    if (options.force) {
      const unlocked = await this.stateManager.forceUnlock(this.target.name);
      if (unlocked) {
        this.logger.warn(`[${this.target.name}] Force option enabled - cleared existing lock`);
      }
    }

    if (!options.force && (await this.stateManager.isLocked(this.target.name))) {
      this.logger.warn(`[${this.target.name}] Build already in progress, skipping`);
      options.onLock?.();
      return BuildStatusManager.createBuildingStatus(this.target.name, {
        gitHash: this.getGitHash(),
        builder: this.getBuilderName(),
      });
    }

    const startTime = Date.now();
    const buildingStatus = BuildStatusManager.createBuildingStatus(this.target.name, {
      gitHash: this.getGitHash(),
      builder: this.getBuilderName(),
    });

    try {
      await this.stateManager.initializeState(this.target);

      await this.stateManager.updateBuildStatus(this.target.name, buildingStatus);

      await this.preBuild(changedFiles);

      await this.executeBuild(options);

      await this.postBuild();

      const metrics = BuildStatusManager.createMetrics(startTime, Date.now());
      const successStatus = BuildStatusManager.createSuccessStatus(this.target.name, metrics, {
        gitHash: this.getGitHash(),
        builder: this.getBuilderName(),
      });

      this.logger.info(
        `[${this.target.name}] Build completed in ${BuildStatusManager.formatDuration(metrics.duration)}`,
      );

      const outputInfo = this.getOutputInfo();
      recordBuildOutput(successStatus, outputInfo);
      if (outputInfo) {
        await this.stateManager.updateAppInfo(this.target.name, {
          outputPath: outputInfo,
        });
      }

      await this.stateManager.updateBuildStatus(this.target.name, successStatus);
      return successStatus;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const buildError = BuildStatusManager.createError(errorMessage);
      const metrics = BuildStatusManager.createMetrics(startTime, Date.now());

      const failureStatus = BuildStatusManager.createFailureStatus(
        this.target.name,
        buildError,
        metrics,
        {
          gitHash: this.getGitHash(),
          builder: this.getBuilderName(),
        },
      );

      this.logger.error(`[${this.target.name}] Build failed: ${buildError.message}`);

      await this.stateManager.updateBuildStatus(this.target.name, failureStatus);
      return failureStatus;
    }
  }

  protected getExecutionCommand(): string {
    if (this.target.type === "test" && "testCommand" in this.target) {
      return this.target.testCommand;
    }
    return this.target.buildCommand || "";
  }

  protected async executeBuild(options: BuildOptions = {}): Promise<void> {
    return new Promise((resolve, reject) => {
      const command = this.getExecutionCommand();
      if (!command) {
        reject(new Error(`No command defined for ${this.target.type} target: ${this.target.name}`));
        return;
      }

      const env = {
        ...process.env,
        ...this.target.environment,
      };

      // Always capture output for error diagnosis
      const stdio: ("inherit" | "pipe")[] = ["inherit", "pipe", "pipe"];
      let logStream: WriteStream | null = null;
      let buildSettled = false;
      let logStreamError: Error | undefined;
      let terminateTree: Promise<void> | undefined;
      let errorBuffer: string[] = [];
      let lastOutputLines: string[] = [];
      const maxErrorLines = 50;
      const maxOutputLines = 100;
      let lastProgressPercent = -1;
      let lastProgressUpdate = 0;
      const throttleMs = 300;
      let testCurrent = 0;
      let testTotal = 0;
      // The log stream can fail before the child exits. Settle once so a later
      // close or a second stream error cannot resolve a failed build or crash.
      const resolveBuild = (): void => {
        if (buildSettled) return;
        buildSettled = true;
        resolve();
      };
      const rejectBuild = (error: unknown): void => {
        if (buildSettled) return;
        buildSettled = true;
        reject(error instanceof Error ? error : new Error(String(error)));
      };
      const stopChild = (): void => {
        if (terminateTree) return;
        // Logging has failed irrecoverably. Kill the owned tree, including
        // descendants retaining pipes after the shell itself has exited.
        terminateTree = new Promise<void>((done) => {
          if (process.platform === "win32" && child.pid) {
            execFile(
              "taskkill",
              ["/PID", String(child.pid), "/T", "/F"],
              { windowsHide: true, timeout: 1500 },
              () => done(),
            );
          } else {
            try {
              if (child.pid) process.kill(-child.pid, "SIGKILL");
              else child.kill("SIGKILL");
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
                child.kill("SIGKILL");
              }
            }
            done();
          }
        });
      };
      const failBuildForLogStream = (error: unknown): void => {
        if (logStreamError) return;
        const stream = logStream;
        logStream = null;
        const message = error instanceof Error ? error.message : String(error);
        // Keep the failure, but settle from the close handler. Settling here
        // lets the queue start a new build while this child is still writing,
        // and the old close handler then clears that newer currentProcess.
        logStreamError = new Error(`Failed to write build log: ${message}`);
        if (stream && !stream.destroyed) {
          stream.destroy();
        }
        stopChild();
      };
      const writeBuildLog = (chunk: string | Uint8Array): void => {
        const stream = logStream;
        if (!stream || logStreamError) return;
        try {
          stream.write(chunk);
        } catch (error) {
          failBuildForLogStream(error);
        }
      };
      const finishLogStream = async (): Promise<void> => {
        const stream = logStream;
        logStream = null;
        if (!stream || logStreamError) return;
        // Node can destroy the stream before the error event. The flush
        // failure is already on stream.errored in that window.
        if (stream.destroyed) {
          if (stream.errored) failBuildForLogStream(stream.errored);
          return;
        }

        await new Promise<void>((done) => {
          let finished = false;
          const complete = (error?: Error | null): void => {
            if (finished) return;
            finished = true;
            stream.removeListener("error", onError);
            // Node 24 reports a failed flush to this callback before "error".
            if (error) {
              failBuildForLogStream(error);
            } else if (stream.errored) {
              failBuildForLogStream(stream.errored);
            }
            done();
          };
          const onError = (error: Error): void => {
            complete(error);
          };
          stream.once("error", onError);
          try {
            stream.end(complete);
          } catch (error) {
            complete(error instanceof Error ? error : new Error(String(error)));
          }
        });
      };
      const updateProgress = (progress: BuildProgress) => {
        const now = Date.now();
        if (progress.percent === lastProgressPercent && now - lastProgressUpdate < throttleMs) {
          return;
        }
        lastProgressPercent = progress.percent;
        lastProgressUpdate = now;
        const buildingStatus: BuildStatus = BuildStatusManager.createBuildingStatus(
          this.target.name,
          { gitHash: this.getGitHash(), builder: this.getBuilderName() },
        );
        buildingStatus.progress = progress;
        void this.stateManager.updateBuildStatus(this.target.name, buildingStatus);
      };

      if (options.captureLogs && options.logFile) {
        // Create log directory if it doesn't exist
        const logDir = dirname(options.logFile);
        mkdirSync(logDir, { recursive: true });

        // Attach the listener before any write. An unhandled stream error
        // kills the watcher, which has no uncaughtException handler.
        const stream = createWriteStream(options.logFile, { flags: "w" });
        stream.on("error", failBuildForLogStream);
        logStream = stream;
      }

      const child = spawn(command, {
        cwd: this.projectRoot,
        env,
        shell: true,
        detached: process.platform !== "win32",
        stdio,
      });

      this.currentProcess = child;
      const forwardSignal = (signal: NodeJS.Signals): void => {
        try {
          if (child.pid && process.platform !== "win32") process.kill(-child.pid, signal);
          else child.kill(signal);
        } catch {
          // The group may already have exited.
        }
      };
      const forwardOnce = (signal: "SIGINT" | "SIGTERM") => {
        const handler = () => {
          process.off(signal, handler);
          forwardSignal(signal);
          if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
        };
        process.on(signal, handler);
        return handler;
      };
      const onSigint = forwardOnce("SIGINT");
      const onSigterm = forwardOnce("SIGTERM");

      if (child.stdout && child.stderr) {
        child.stdout.on("data", (data) => {
          const output = data.toString();

          // Extract build/test progress indicators like "[12/50] Compiling Foo.swift"
          for (const raw of output.split("\n")) {
            const line = stripAnsi(raw).replace(/\r/g, "");
            const match = line.match(/^\[(\d+)\/(\d+)\]\s*(.*)$/);
            if (match) {
              const current = Number.parseInt(match[1], 10);
              const total = Number.parseInt(match[2], 10);
              if (Number.isFinite(current) && Number.isFinite(total) && total > 0) {
                const percent = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
                const label = match[3]?.trim() || undefined;
                updateProgress({
                  current,
                  total,
                  percent,
                  label,
                  updatedAt: new Date().toISOString(),
                });
              }
            }

            // Vitest structured-ish progress lines, e.g. "Tests 2 failed | 5 passed | 7 total"
            const vitestProgress = parseVitestProgressLine(line);
            if (vitestProgress) {
              updateProgress(vitestProgress);
            }

            if (this.target.type !== "test") continue;

            const testCase =
              /^Test Case '(?:-\[[^ ]+ )?([^']+)' (passed|failed) \(([\d.]+) seconds\)/.test(line);
            if (testCase) {
              testCurrent++;
              testTotal = Math.max(testTotal, testCurrent);
            } else {
              const executed = line.match(/^Executed (\d+) tests?, with /);
              if (!executed) continue;
              const reported = Number.parseInt(executed[1], 10);
              if (!Number.isFinite(reported) || reported <= 0) continue;
              testTotal = Math.max(testTotal, reported);
            }
            updateProgress({
              current: testCurrent,
              total: testTotal,
              percent: Math.min(100, Math.round((testCurrent / testTotal) * 100)),
              label: `${testCase ? "Test" : "Tests"} ${testCurrent}/${testTotal}`,
              updatedAt: new Date().toISOString(),
            });
          }

          const lines = output.split("\n").filter((l: string) => l.trim());
          lastOutputLines.push(...lines);
          if (lastOutputLines.length > maxOutputLines) {
            lastOutputLines = lastOutputLines.slice(-maxOutputLines);
          }

          writeBuildLog(data);

          process.stdout.write(data);
        });

        child.stderr.on("data", (data) => {
          const error = data.toString();

          const lines = error.split("\n").filter((l: string) => l.trim());
          errorBuffer.push(...lines);
          if (errorBuffer.length > maxErrorLines) {
            errorBuffer = errorBuffer.slice(-maxErrorLines);
          }

          writeBuildLog(data);

          process.stderr.write(data);
        });
      }

      const finish = async (code: number | null, error?: Error) => {
        try {
          await finishLogStream();
        } catch (finishError) {
          failBuildForLogStream(finishError);
        }
        await terminateTree;
        process.off("SIGINT", onSigint);
        process.off("SIGTERM", onSigterm);
        if (this.currentProcess === child) this.currentProcess = undefined;
        if (logStreamError) return rejectBuild(logStreamError);
        if (buildSettled) return;
        if (!error && code === 0) return resolveBuild();

        let message = `Build process exited with code ${code}`;
        if (errorBuffer.length > 0) {
          message += `\n\nLast error output:\n${errorBuffer.slice(-10).join("\n")}`;
        } else if (lastOutputLines.length > 0) {
          message += `\n\nLast output:\n${lastOutputLines.slice(-10).join("\n")}`;
        }
        try {
          await this.stateManager.updateBuildError(this.target.name, {
            exitCode: error ? -1 : code || 1,
            errorOutput: error ? [error.message] : errorBuffer.slice(-20),
            lastOutput: lastOutputLines.slice(-20),
            command,
            timestamp: new Date().toISOString(),
          });
        } catch (stateError) {
          this.logger.error(`Failed to store build error context: ${stateError}`);
        }

        rejectBuild(error ?? new Error(message));
      };
      child.on("close", (code) => void finish(code));
      child.on("error", (error) => void finish(null, error));
    });
  }

  protected getGitHash(): string {
    try {
      return execSync("git rev-parse --short HEAD", {
        cwd: this.projectRoot,
        encoding: "utf-8",
      }).trim();
    } catch {
      return "unknown";
    }
  }

  protected getBuilderName(): string {
    return this.target.type;
  }

  /**
   * Expose builder name for logging/telemetry without widening protected access.
   */
  public describeBuilder(): string {
    return this.getBuilderName();
  }

  private formatChangedFiles(changedFiles: string[]): string {
    if (changedFiles.length === 0) {
      return "";
    }

    const maxFilesToShow = 3;
    const filesToShow = changedFiles.slice(0, maxFilesToShow);
    const remainingCount = changedFiles.length - maxFilesToShow;

    let fileList = filesToShow.join(", ");

    if (remainingCount > 0) {
      fileList += `, +${remainingCount} more`;
    }

    return `: ${fileList}`;
  }

  public stop(): void {
    if (this.currentProcess) {
      this.logger.info(`[${this.target.name}] Stopping build process`);
      try {
        if (this.currentProcess.pid && process.platform !== "win32") {
          process.kill(-this.currentProcess.pid, "SIGTERM");
        } else {
          this.currentProcess.kill("SIGTERM");
        }
      } catch {
        // The process may have exited before stop was called.
      }
      this.currentProcess = undefined;
    }
  }

  protected async preBuild(_changedFiles: string[]): Promise<void> {}

  protected async postBuild(): Promise<void> {}

  public abstract validate(): Promise<void>;
  public abstract getOutputInfo(): string | undefined;
}
