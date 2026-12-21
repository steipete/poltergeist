import { spawn } from "child_process";
import { createHash } from "crypto";
import { existsSync, openSync } from "fs";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { dirname, join, sep } from "path";
import { fileURLToPath } from "url";
import type { Logger } from "../logger.js";
import type { PoltergeistConfig } from "../types.js";
import { FileSystemUtils } from "../utils/filesystem.js";
import { ProcessManager } from "../utils/process-manager.js";
import { bunRuntime, spawnBunDaemon } from "./daemon-manager-bun.js";

export interface DaemonInfo {
  pid: number;
  startTime: string;
  logFile: string;
  projectPath: string;
  configPath?: string;
}

export interface DaemonOptions {
  projectRoot: string;
  configPath?: string;
  target?: string;
  verbose?: boolean;
  logLevel?: string;
}

interface DaemonMessage {
  type: "started" | "error";
  pid?: number;
  error?: string;
}

export class DaemonManager {
  constructor(private readonly logger: Logger) {}

  private getTimeoutMs(): number {
    const env = process.env.POLTERGEIST_DAEMON_TIMEOUT;
    const parsed = env ? Number.parseInt(env, 10) : Number.NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 30000;
  }

  private daemonFile(projectPath: string, extension: "json" | "log"): string {
    const projectName = projectPath.split(sep).pop() || "unknown";
    const hash = createHash("sha256").update(projectPath).digest("hex").substring(0, 8);
    return join(FileSystemUtils.getStateDirectory(), `${projectName}-${hash}-daemon.${extension}`);
  }

  private getLogFilePath(projectPath: string, targetName?: string): string {
    return targetName
      ? FileSystemUtils.getLogFilePath(projectPath, targetName)
      : this.daemonFile(projectPath, "log");
  }

  async isDaemonRunning(projectPath: string): Promise<boolean> {
    return (await this.readDaemonInfo(projectPath, true)) !== null;
  }

  async getDaemonInfo(projectPath: string): Promise<DaemonInfo | null> {
    return this.readDaemonInfo(projectPath, false);
  }

  private async readDaemonInfo(
    projectPath: string,
    logErrors: boolean,
  ): Promise<DaemonInfo | null> {
    const infoPath = this.daemonFile(projectPath, "json");
    if (!existsSync(infoPath)) return null;
    try {
      const info: DaemonInfo = JSON.parse(await readFile(infoPath, "utf-8"));
      if (ProcessManager.isProcessAlive(info.pid)) return info;
      await this.cleanupDaemonInfo(projectPath);
    } catch (error) {
      if (logErrors) this.logger.error("Failed to read daemon info:", error);
    }
    return null;
  }

  /**
   * Start a daemon process with retry logic
   */
  async startDaemonWithRetry(
    config: PoltergeistConfig,
    options: DaemonOptions,
    maxRetries = 3,
  ): Promise<number> {
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        this.logger.info(`Starting daemon (attempt ${attempt}/${maxRetries})...`);
        return await this.startDaemon(config, options);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (lastError.message?.includes("Daemon startup timeout")) throw lastError;
        this.logger.warn(
          `Daemon startup failed (attempt ${attempt}/${maxRetries}): ${lastError.message}`,
        );

        if (attempt < maxRetries) {
          const delay = 2 ** (attempt - 1) * 1000;
          this.logger.info(`Retrying in ${delay}ms...`);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    throw new Error(
      `Failed to start daemon after ${maxRetries} attempts: ${lastError?.message || "Unknown error"}`,
    );
  }

  private async startDaemon(config: PoltergeistConfig, options: DaemonOptions): Promise<number> {
    const timeoutMs = this.getTimeoutMs();
    const { projectRoot, configPath, target, verbose, logLevel } = options;

    if (await this.isDaemonRunning(projectRoot)) {
      throw new Error("Daemon already running for this project");
    }

    const stateDir = FileSystemUtils.getStateDirectory();
    await mkdir(stateDir, { recursive: true });

    const logFile = this.getLogFilePath(projectRoot, target);
    // daemon-worker lives next to this file; prefer built .js, fall back to .ts with tsx loader
    const daemonDir =
      typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));
    const daemonWorkerJs = join(daemonDir, "daemon-worker.js");
    const daemonWorkerTs = join(daemonDir, "daemon-worker.ts");
    const tsxLoader = join(
      daemonDir,
      "..",
      "..",
      "node_modules",
      "tsx",
      "dist",
      "esm",
      "index.mjs",
    );

    let daemonWorkerPath = daemonWorkerJs;
    const spawnArgs: string[] = [];

    if (!existsSync(daemonWorkerJs) && existsSync(daemonWorkerTs)) {
      if (!existsSync(tsxLoader)) {
        throw new Error(
          "daemon-worker.js not found and tsx runtime missing. " +
            "Run pnpm install in the poltergeist repo or build the JS output.",
        );
      }
      daemonWorkerPath = daemonWorkerTs;
      spawnArgs.push("--import", tsxLoader);
      this.logger.debug(`Using TS daemon worker via tsx import at ${tsxLoader}`);
    }

    const daemonArgs = JSON.stringify({
      config,
      projectRoot,
      configPath,
      target,
      verbose,
      logLevel,
      logFile,
    });

    if (process.versions.bun && process.execPath !== "bun") {
      const argsFile = join(stateDir, `daemon-args-${Date.now()}.json`);
      await writeFile(argsFile, daemonArgs);
      const removeArgs = async () => {
        try {
          await unlink(argsFile);
        } catch (error) {
          // The worker also removes the argument file on startup.
          if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            this.logger.debug(`Could not remove daemon arguments: ${error}`);
        }
      };
      try {
        const pid = await this.startBunDaemon(argsFile, projectRoot, logFile);
        await this.saveDaemonInfo(projectRoot, configPath, pid, logFile);
        this.logger.info(`Daemon started successfully with PID ${pid}`);
        setTimeout(removeArgs, 5000);
        return pid;
      } catch (error) {
        await removeArgs();
        throw error;
      }
    }

    this.logger.debug("Spawning daemon with args:", {
      daemonWorkerPath,
      configPath,
      projectRoot,
    });
    const captureOutput = process.env.POLTERGEIST_DEBUG_DAEMON === "true";
    const stdio: Array<number | "ignore" | "pipe" | "ipc"> = [
      "ignore",
      captureOutput ? "pipe" : "ignore",
      captureOutput ? "pipe" : "ignore",
      "ipc",
    ];

    const child = spawn(process.execPath, [...spawnArgs, daemonWorkerPath, daemonArgs], {
      detached: true,
      stdio,
      env: { ...process.env },
      cwd: projectRoot,
    });

    if (captureOutput && child.stdout) {
      child.stdout.on("data", (data: Buffer) => {
        this.logger.debug("Daemon stdout:", data.toString());
      });
    }
    if (captureOutput && child.stderr) {
      child.stderr.on("data", (data: Buffer) => {
        this.logger.error("Daemon stderr:", data.toString());
      });
    }
    return new Promise<number>((resolve, reject) => {
      const triggerTimeout = () => {
        if (process.env.POLTERGEIST_DEBUG_DAEMON === "true") {
          this.logger.debug(`[DaemonManager] timeout fired after ${timeoutMs}ms`);
        }
        child.kill();
        reject(
          new Error(
            `Daemon startup timeout after ${timeoutMs}ms. ` +
              "Try setting POLTERGEIST_DAEMON_TIMEOUT environment variable to a higher value.",
          ),
        );
      };

      const timeout = setTimeout(triggerTimeout, timeoutMs);

      child.once("error", (error) => {
        clearTimeout(timeout);
        this.logger.error("Child process error:", error);
        reject(new Error(`Failed to spawn daemon: ${error.message}`));
      });

      child.once("exit", (code, signal) => {
        clearTimeout(timeout);
        if (code !== 0) {
          this.logger.error(`Child process exited with code ${code}, signal ${signal}`);
          reject(new Error(`Daemon exited with code ${code}`));
        }
      });

      child.once("message", async (message: DaemonMessage) => {
        clearTimeout(timeout);
        this.logger.debug("Received IPC message:", message);

        if (message.type === "started" && message.pid) {
          await this.saveDaemonInfo(projectRoot, configPath, message.pid, logFile);

          // We no longer need daemon stdout/stderr once startup succeeds.
          for (const stream of [child.stdout, child.stderr]) {
            stream?.removeAllListeners();
            stream?.destroy();
          }

          // Detach from parent - disconnect IPC first, then unref
          child.disconnect();
          child.unref();

          resolve(message.pid);
        } else if (message.type === "error") {
          reject(new Error(message.error || "Daemon startup failed"));
        }
      });
    });
  }

  private async startBunDaemon(
    argsFile: string,
    projectRoot: string,
    logFile: string,
  ): Promise<number> {
    const execPath = process.execPath;
    if (typeof bunRuntime()?.spawn === "function") {
      this.logger.info("Using Bun.spawn with IPC for daemon");
      return spawnBunDaemon(execPath, argsFile, projectRoot, logFile, this.logger);
    }

    // Older standalone runtimes lack Bun.spawn with IPC.
    this.logger.info(`Using spawn for Bun standalone daemon (fallback): ${execPath}`);
    const child = spawn(execPath, ["--daemon-mode", argsFile], {
      detached: true,
      stdio: ["ignore", openSync(logFile, "a"), openSync(logFile, "a")],
      cwd: projectRoot,
      env: process.env,
    });
    const pid = child.pid;
    if (!pid) throw new Error("Failed to start daemon process - no PID returned");
    child.unref();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (!ProcessManager.isProcessAlive(pid))
      throw new Error("Daemon process exited immediately after starting");
    return pid;
  }

  async stopDaemon(projectPath: string): Promise<void> {
    const info = await this.getDaemonInfo(projectPath);

    if (!info) {
      throw new Error("No daemon running for this project");
    }

    try {
      process.kill(info.pid, "SIGTERM");

      await this.waitForProcessExit(info.pid, 5000);

      await this.cleanupDaemonInfo(projectPath);
    } catch (error) {
      // Force kill if graceful shutdown failed
      try {
        process.kill(info.pid, "SIGKILL");
      } catch {
        // Process already dead
      }

      await this.cleanupDaemonInfo(projectPath);
      throw new Error(`Failed to stop daemon: ${error}`);
    }
  }

  private async saveDaemonInfo(
    projectRoot: string,
    configPath: string | undefined,
    pid: number,
    logFile: string,
  ): Promise<void> {
    const infoPath = this.daemonFile(projectRoot, "json");
    const info: DaemonInfo = {
      pid,
      startTime: new Date().toISOString(),
      logFile,
      projectPath: projectRoot,
      configPath,
    };
    await mkdir(dirname(infoPath), { recursive: true });
    await writeFile(infoPath, JSON.stringify(info, null, 2));
  }

  /**
   * Clean up daemon info file
   */
  private async cleanupDaemonInfo(projectPath: string): Promise<void> {
    const infoPath = this.daemonFile(projectPath, "json");
    try {
      await unlink(infoPath);
    } catch {
      // Ignore if file doesn't exist
    }
  }

  /**
   * Wait for a process to exit
   */
  private async waitForProcessExit(pid: number, timeout: number): Promise<void> {
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      if (!ProcessManager.isProcessAlive(pid)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Process exit timeout");
  }

  /**
   * Read the last N lines from the log file
   */
  async readLogFile(projectPath: string, lines?: number): Promise<string[]> {
    const logFile = this.getLogFilePath(projectPath);

    if (!existsSync(logFile)) {
      return [];
    }

    try {
      const content = await readFile(logFile, "utf-8");
      const allLines = content.split("\n").filter((line) => line.trim());

      if (lines && lines > 0) {
        return allLines.slice(-lines);
      }

      return allLines;
    } catch (error) {
      this.logger.error("Failed to read log file:", error);
      return [];
    }
  }
}
