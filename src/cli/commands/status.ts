import chalk from "chalk";
import type { Command } from "commander";
import { createPoltergeist } from "../../factories.js";
import { SimpleLogger } from "../../logger.js";
import { runStatusPanel } from "../../panel/run-panel.js";
import type { StatusObject } from "../../status/types.js";
import type { PoltergeistConfig } from "../../types.js";
import { ghost, poltergeistMessage } from "../../utils/ghost.js";
import { DEFAULT_LOG_CHANNEL, sanitizeLogChannel } from "../../utils/log-channels.js";
import { validateTarget } from "../../utils/target-validator.js";
import { resolveLogPath } from "../log-path-resolver.js";
import { displayLogs } from "../logging.js";
import { applyConfigOption } from "../options.js";
import { exitWithError, loadConfigOrExit, parseGitModeOrExit } from "../shared.js";
import { formatTargetStatus } from "../status-formatters.js";

export const registerStatusCommands = (program: Command): void => {
  const panelCmd = program
    .command("panel")
    .description("Open the interactive status panel")
    .option("--verbose", "Enable verbose logging (same as --log-level debug)")
    .option("--git-mode <mode>", "Git summary mode (ai | list)", "ai")
    .option("--script-events", "Stream script events to stdout as JSONL")
    .action(async (options) => {
      const { config, projectRoot, configPath } = await loadConfigOrExit(options.config);
      const logger = new SimpleLogger(
        undefined,
        options.verbose ? "debug" : config.logging?.level || "info",
      );
      const gitSummaryMode = parseGitModeOrExit(options.gitMode);
      await runStatusPanel({
        config,
        projectRoot,
        configPath,
        logger,
        gitSummaryMode,
        scriptEventsToStdout: Boolean(options.scriptEvents),
      });
    });

  applyConfigOption(panelCmd);

  const statusCmd = program
    .command("status [view]")
    .description("Check Poltergeist status")
    .option("-t, --target <name>", "Check specific target status")
    .option("--verbose", "Show detailed status information")
    .option("--json", "Output status as JSON")
    .option("--git-mode <mode>", "Git summary mode (ai | list)", "ai")
    .action(async (view: string | undefined, options) => {
      const { config, projectRoot, configPath } = await loadConfigOrExit(options.config);

      try {
        const logger = new SimpleLogger(undefined, config.logging?.level || "info");

        if (view === "panel") {
          if (options.json) {
            exitWithError("--json is not compatible with the panel view.");
          }
          const gitSummaryMode = parseGitModeOrExit(options.gitMode);

          await runStatusPanel({
            config,
            projectRoot,
            configPath,
            logger,
            gitSummaryMode,
          });
          return;
        }

        const effectiveTarget = options.target ?? (view && view !== "panel" ? view : undefined);
        const poltergeist = createPoltergeist(config, projectRoot, logger, configPath);
        const status = await poltergeist.getStatus(effectiveTarget);

        if (options.json) {
          console.log(JSON.stringify(status, null, 2));
        } else {
          console.log(chalk.cyan(`${ghost.brand()} Poltergeist Status`));
          console.log(chalk.gray("═".repeat(50)));

          if (effectiveTarget) {
            const targetStatus = status[effectiveTarget];
            if (!targetStatus) {
              console.log(chalk.yellow(`Target '${effectiveTarget}' not found`));
            } else {
              formatTargetStatus(effectiveTarget, targetStatus, options.verbose);
            }
          } else {
            const targets = Object.keys(status).filter((key) => !key.startsWith("_"));
            if (targets.length === 0) {
              console.log(chalk.gray("No targets configured"));
            } else {
              targets.forEach((name) => {
                formatTargetStatus(name, status[name], options.verbose);
                console.log();
              });
            }

            console.log(
              chalk.gray('Tip: run "poltergeist status panel" to open the live dashboard.'),
            );
          }
        }
      } catch (error) {
        exitWithError(poltergeistMessage("error", `Failed to get status: ${error}`));
      }
    });

  applyConfigOption(statusCmd);

  const logsCmd = program
    .command("logs [target]")
    .description("Show Poltergeist logs")
    .option("-t, --tail <number>", "Number of lines to show (default: 100)")
    .option("-f, --follow", "Follow log output")
    .option("-C, --channel <name>", "Log channel to display (default: build)")
    .option("--json", "Output logs in JSON format")
    .action(async (targetName, options) => {
      const { config, projectRoot, configPath } = await loadConfigOrExit(options.config, {
        allowMissing: true,
      });

      await showLogs(config, projectRoot, configPath, targetName, options);
    });

  applyConfigOption(logsCmd);

  const waitCmd = program
    .command("wait [target]")
    .description("Wait for a build to complete")
    .option("-t, --timeout <seconds>", "Maximum time to wait in seconds", "300")
    .option("--json", "Output result as JSON")
    .action(async (targetName, options) => {
      const { config, projectRoot } = await loadConfigOrExit(options.config);
      const logger = new SimpleLogger(undefined, config.logging?.level || "info");
      const poltergeist = createPoltergeist(config, projectRoot, logger, options.config || "");

      const status = await poltergeist.getStatus();

      const activeBuilds = buildingTargets(status);
      let resolvedTarget: string;
      let resolvedStatus: StatusObject;

      if (targetName) {
        const statusObj = status[targetName] as StatusObject | undefined;
        const targetExistsInConfig = config.targets.some((t) => t.name === targetName);

        if (!targetExistsInConfig && !statusObj) {
          validateTarget(targetName, config);
        }

        if (statusObj?.lastBuild?.status !== "building") {
          if (options.json) {
            console.log(JSON.stringify({ target: targetName, status: "idle" }));
            return;
          }
          console.log(chalk.yellow(`Target '${targetName}' is not currently building`));
          return exitWithError(`Target '${targetName}' is not currently building`, 0);
        }
        resolvedTarget = targetName;
        resolvedStatus = statusObj;
      } else if (activeBuilds.length === 0) {
        console.log(
          options.json
            ? JSON.stringify({ status: "idle" })
            : chalk.yellow("No builds currently active"),
        );
        return;
      } else if (activeBuilds.length === 1) {
        resolvedTarget = activeBuilds[0].name;
        resolvedStatus = activeBuilds[0].status;
      } else {
        const list = activeBuilds
          .map(({ name, status }) => {
            const buildCommand = status.buildCommand || "build command unknown";
            return `   ${chalk.cyan(name)}: ${chalk.gray(buildCommand)}`;
          })
          .join("\n");
        return exitWithError(
          `❌ Multiple targets building. Please specify:\n${list}\n   Usage: poltergeist wait <target>`,
        );
      }

      const isJson = Boolean(options.json);
      if (!isJson && process.stdout.isTTY) {
        console.log(chalk.blue(`⏳ Waiting for '${resolvedTarget}' to complete...`));
      } else if (!isJson) {
        console.log(buildNonTtyWaitIntro(resolvedTarget, resolvedStatus).join("\n"));
      }

      const timeout = Number.parseInt(options.timeout, 10) * 1000;
      const startTime = Date.now();

      while (true) {
        const updatedStatus = await poltergeist.getStatus(resolvedTarget);
        const targetUpdate = updatedStatus[resolvedTarget] as StatusObject | undefined;
        if (!targetUpdate) {
          if (isJson)
            console.log(
              JSON.stringify({
                target: resolvedTarget,
                status: "error",
                error: "Target disappeared",
              }),
            );
          else {
            console.log("❌ Build failed");
            console.log("Target disappeared");
          }
          return exitWithError("❌ Build failed\nError: Target disappeared");
        }

        const { lastBuild } = targetUpdate;
        const buildStatus = lastBuild?.status;

        if (buildStatus === "success") {
          const durationMs = lastBuild?.duration;
          if (isJson) {
            console.log(
              JSON.stringify(
                {
                  target: resolvedTarget,
                  status: "success",
                  durationMs,
                  startedAt: resolvedStatus.lastBuild?.timestamp,
                  finishedAt: lastBuild?.timestamp,
                },
                null,
                2,
              ),
            );
          } else if (!process.stdout.isTTY) {
            console.log("✅ Build completed successfully");
            if (durationMs) {
              const durSec = Math.round(durationMs / 1000);
              console.log(`Duration: ${durSec}s`);
            }
          } else {
            console.log(chalk.green("✅ Build completed successfully"));
          }
          return;
        } else if (buildStatus === "failure") {
          const summary = lastBuild?.errorSummary ? `\nError: ${lastBuild.errorSummary}` : "";
          if (!isJson) {
            console.log("❌ Build failed");
            if (summary) console.log(summary.trim());
          }
          if (isJson) {
            console.log(
              JSON.stringify(
                {
                  target: resolvedTarget,
                  status: "failure",
                  error: lastBuild?.errorSummary ?? "unknown",
                  startedAt: resolvedStatus.lastBuild?.timestamp,
                  finishedAt: lastBuild?.timestamp,
                },
                null,
                2,
              ),
            );
          }
          exitWithError(`❌ Build failed${summary}`);
        } else if (buildStatus !== "building") {
          const summary =
            buildStatus === undefined ? "unknown" : `Build ended with status: ${buildStatus}`;
          if (!isJson) {
            console.log("❌ Build failed");
            console.log(summary);
          }
          if (isJson) {
            console.log(
              JSON.stringify(
                {
                  target: resolvedTarget,
                  status: buildStatus ?? "unknown",
                  startedAt: resolvedStatus.lastBuild?.timestamp,
                  finishedAt: lastBuild?.timestamp,
                },
                null,
                2,
              ),
            );
          }
          exitWithError(`❌ Build failed\nError: ${summary}`);
        }

        if (Date.now() - startTime > timeout) {
          if (isJson)
            console.log(
              JSON.stringify({
                target: resolvedTarget,
                status: "error",
                error: "Timeout exceeded",
              }),
            );
          else {
            console.log("❌ Build failed");
            console.log("Timeout exceeded");
          }
          exitWithError("❌ Build failed\nError: Timeout exceeded");
        }

        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    });
  applyConfigOption(waitCmd);
};

function buildingTargets(status: Record<string, unknown>) {
  return Object.entries(status).flatMap(([name, value]) => {
    const target = value as StatusObject;
    return !name.startsWith("_") && target.lastBuild?.status === "building"
      ? [{ name, status: target }]
      : [];
  });
}

const buildNonTtyWaitIntro = (target: string, status: StatusObject): string[] => {
  const lines = [`⏳ Waiting for '${target}' build...`];

  if (status.buildCommand) {
    lines.push(`Command: ${status.buildCommand}`);
  }

  if (status.lastBuild?.timestamp) {
    const elapsed = Date.now() - new Date(status.lastBuild.timestamp).getTime();
    const elapsedSec = Math.round(elapsed / 1000);

    if (status.buildStats?.averageDuration) {
      const avgSec = Math.round(status.buildStats.averageDuration / 1000);
      const remaining = Math.max(0, avgSec - elapsedSec);
      lines.push(`Started: ${elapsedSec}s ago, ~${remaining}s remaining`);
    } else {
      lines.push(`Started: ${elapsedSec}s ago`);
    }
  }

  return lines;
};

async function showLogs(
  config: PoltergeistConfig,
  projectRoot: string,
  configPath: string | undefined,
  targetName: string | undefined,
  options: { channel?: string; config?: string; tail?: string; follow?: boolean; json?: boolean },
): Promise<void> {
  const logChannel = sanitizeLogChannel(options.channel ?? DEFAULT_LOG_CHANNEL);

  const logger = new SimpleLogger(undefined, config.logging?.level || "info");
  const poltergeist = createPoltergeist(config, projectRoot, logger, configPath || "");
  const status = await poltergeist.getStatus();

  const enabledTargets = config.targets.filter((t) => t.enabled);
  if (!targetName) {
    const active = buildingTargets(status);
    if (active.length === 1) {
      targetName = active[0].name;
    } else if (enabledTargets.length === 0) {
      exitWithError("No targets configured; specify a target with --target");
    } else if (enabledTargets.length === 1) {
      targetName = enabledTargets[0]?.name;
    } else {
      const list = enabledTargets.map((t) => `  • ${t.name}`).join("\n");
      exitWithError(`❌ Multiple targets building. Please specify:\n${list}`);
    }
  }

  const resolved = resolveLogPath({
    channel: logChannel,
    config,
    projectRoot,
    targetName,
  });

  if (!resolved.logFile) {
    return exitWithError(
      `No log file found for target: ${resolved.target ?? "unknown"}\n💡 Start Poltergeist to generate logs: poltergeist start`,
    );
  }

  try {
    const lines = options.tail || "100";
    await displayLogs(resolved.logFile, {
      target: resolved.target,
      lines,
      follow: options.follow,
      json: options.json,
    });
  } catch (error) {
    exitWithError(`Failed to read logs: ${error instanceof Error ? error.message : error}`);
  }
}
