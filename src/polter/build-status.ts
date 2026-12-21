import chalk from "chalk";
import ora from "ora";

import type { PoltergeistState } from "../state.js";
import type { Target } from "../types.js";
import { BuildStatusManager } from "../utils/build-status-manager.js";
import { FileSystemUtils } from "../utils/filesystem.js";
import { poltergeistMessage } from "../utils/ghost.js";
import { readLastLines } from "./logs.js";
import { hasRichTTY } from "./terminal.js";

export function getStateFile(projectRoot: string, targetName: string): string | null {
  try {
    return FileSystemUtils.getStateFilePath(projectRoot, targetName);
  } catch {
    return null;
  }
}

export function isPoltergeistRunning(state: PoltergeistState | null): boolean {
  if (!state?.process?.lastHeartbeat || !state.process.isActive) return false;
  return Date.now() - new Date(state.process.lastHeartbeat).getTime() < 10_000;
}

export async function getBuildStatus(
  projectRoot: string,
  target: Target,
): Promise<"building" | "failed" | "success" | "unknown" | "poltergeist-not-running"> {
  try {
    const stateFilePath = FileSystemUtils.getStateFilePath(projectRoot, target.name);

    const state = FileSystemUtils.readJsonFileStrict<PoltergeistState>(stateFilePath);

    if (!state) {
      return "unknown";
    }

    if (!isPoltergeistRunning(state)) {
      return "poltergeist-not-running";
    }

    if (!state.lastBuild) return "unknown";
    if (BuildStatusManager.isBuilding(state.lastBuild)) return "building";
    if (BuildStatusManager.isFailure(state.lastBuild)) return "failed";
    if (BuildStatusManager.isSuccess(state.lastBuild)) return "success";
    return "unknown";
  } catch (error) {
    console.warn(
      chalk.yellow(
        poltergeistMessage(
          "warning",
          `⚠ Could not read build status: ${error instanceof Error ? error.message : error}`,
        ),
      ),
    );
    return "unknown";
  }
}

export function warnIfBuildStaleByAge(projectRoot: string, targetName: string): void {
  const statePath = getStateFile(projectRoot, targetName);
  if (!statePath) return;

  try {
    const state = FileSystemUtils.readJsonFileStrict<PoltergeistState>(statePath);
    if (!state) return;
    const ts = state.lastBuild?.timestamp;
    if (!ts) return;

    const ageMs = Date.now() - new Date(ts).getTime();
    if (Number.isNaN(ageMs)) return;

    const threshold = 10 * 60_000;
    if (ageMs > threshold) {
      const ageMinutes = Math.floor(ageMs / 60_000);
      const formatted = new Date(ts).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      console.warn(
        chalk.yellow(
          poltergeistMessage(
            "warning",
            `Build is ${ageMinutes}m old (last build ${formatted}); consider rebuilding.`,
          ),
        ),
      );
    }
  } catch {
    // If stale warning fails, continue without blocking execution
  }
}

export async function waitForBuildCompletion(
  projectRoot: string,
  target: Target,
  timeoutMs = 300_000,
  logOptions: { showLogs: boolean; logLines: number } = { showLogs: true, logLines: 5 },
): Promise<"success" | "failed" | "timeout"> {
  const startTime = Date.now();
  const supportsRichTTY = hasRichTTY();

  const spinner = supportsRichTTY
    ? ora({
        text: "Build in progress...",
        color: "cyan",
        spinner: "dots",
        isEnabled: true,
      })
    : null;

  const reportSuccess = (message: string) => {
    if (spinner) {
      spinner.succeed(message);
    } else {
      console.log(chalk.green(poltergeistMessage("success", message)));
    }
  };

  const reportFailure = (message: string) => {
    if (spinner) {
      spinner.fail(message);
    } else {
      console.error(chalk.red(poltergeistMessage("error", message)));
    }
  };

  if (spinner) {
    spinner.start();
  } else {
    console.log(
      chalk.cyan(
        poltergeistMessage(
          "info",
          "👻 [Poltergeist] Build in progress (non-interactive terminal, waiting quietly)",
        ),
      ),
    );
    if (logOptions.showLogs) {
      console.log(
        chalk.gray(
          poltergeistMessage(
            "info",
            "Log streaming disabled automatically (TTY features unavailable)",
          ),
        ),
      );
    }
  }

  const logFile = FileSystemUtils.getLogFilePath(projectRoot, target.name);

  let timeInterval: NodeJS.Timeout | null = null;
  if (spinner) {
    timeInterval = setInterval(() => {
      const seconds = Math.round((Date.now() - startTime) / 100) / 10;
      const lines = logOptions.showLogs ? readLastLines(logFile, logOptions.logLines) : [];
      spinner.text =
        `Build in progress... ${seconds}s` + lines.map((line) => `\n│ ${line.trim()}`).join("");
    }, 100);
  }

  try {
    while (Date.now() - startTime < timeoutMs) {
      let status = await getBuildStatus(projectRoot, target);
      if (status === "building") {
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }

      // Confirm an inconclusive transition once before falling back to the available artifact.
      if (status !== "success" && status !== "failed") {
        status = await getBuildStatus(projectRoot, target);
      }
      if (status === "failed") {
        reportFailure("Build failed");
        return "failed";
      }
      reportSuccess(
        status === "success" ? "Build completed successfully" : "Build process completed",
      );
      return "success";
    }

    reportFailure("Build timeout");
    return "timeout";
  } catch (error) {
    reportFailure("Build error");
    throw error;
  } finally {
    if (timeInterval) clearInterval(timeInterval);
  }
}
