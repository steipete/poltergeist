#!/usr/bin/env node

import { createPoltergeist } from "../factories.js";
import { createLogger } from "../logger.js";
import type { PoltergeistConfig } from "../types.js";

import type { DaemonOptions } from "./daemon-manager.js";

interface DaemonArgs extends DaemonOptions {
  config: PoltergeistConfig;
  logFile: string;
}

export async function runDaemon(args: DaemonArgs): Promise<void> {
  const { config, projectRoot, configPath, target, verbose, logLevel, logFile } = args;

  if (process.env.POLTERGEIST_DEBUG_DAEMON === "true") {
    console.error("[daemon-worker] argv:", process.argv);
    console.error(
      "[daemon-worker] configPath:",
      configPath,
      "projectRoot:",
      projectRoot,
      "target:",
      target,
    );
  }

  // Priority: logLevel flag > verbose flag > config > default
  const effectiveLogLevel = logLevel || (verbose ? "debug" : config.logging?.level || "info");
  // Pass target name if running a specific target, otherwise undefined for multi-target daemon
  const logger = createLogger(logFile, effectiveLogLevel, target);

  try {
    logger.info("Daemon starting", { projectRoot, target });

    const poltergeist = createPoltergeist(config, projectRoot, logger, configPath);

    const shutdown = async (signal: string) => {
      logger.info(`Received ${signal}, shutting down gracefully...`);
      try {
        await poltergeist.stop();
        logger.info("Daemon stopped successfully");
        process.exit(0);
      } catch (error) {
        logger.error("Error during shutdown:", error);
        process.exit(1);
      }
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));

    logger.info("Starting Poltergeist...");

    let readyNotified = false;
    const notifyParentReady = () => {
      if (readyNotified) {
        return;
      }
      readyNotified = true;
      logger.info("Daemon ready — initial builds continuing in background");
      logger.debug(`process.send available: ${typeof process.send}`);
      if (process.send) {
        try {
          process.send({ type: "started", pid: process.pid });
          logger.debug("Started message sent successfully");
        } catch (ipcError) {
          logger.error("Failed to send IPC message:", ipcError);
        }
      } else {
        logger.warn("No IPC channel available (process.send is undefined)");
      }
    };

    poltergeist.onReady(notifyParentReady);

    await poltergeist.start(target, { waitForInitialBuilds: false });
    logger.info("Daemon started successfully (initial builds running in background)");

    // Shutdown handlers exit the process. Keep it alive even when there are no targets.
    setInterval(() => {}, 60_000);
    await new Promise<void>(() => {});
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : undefined;
    logger.error("Daemon startup failed:", errorMessage);
    if (errorStack) {
      logger.error("Stack trace:", errorStack);
    }

    if (process.send) {
      process.send({ type: "error", error: errorMessage });
    }

    process.exit(1);
  }
}

// Only run directly if this is the main module (not imported)
if (
  process.argv[1]?.endsWith("daemon-worker.js") ||
  process.argv[1]?.endsWith("daemon-worker.ts") ||
  process.argv.includes("--daemon-worker")
) {
  const flag = process.argv.indexOf("--daemon-worker");
  const argsString = (flag !== -1 && process.argv[flag + 1]) || process.argv[2];
  if (!argsString) {
    console.error("Daemon worker requires arguments");
    process.exit(1);
  }

  try {
    const args: DaemonArgs = JSON.parse(argsString);
    runDaemon(args).catch((error) => {
      console.error("Daemon worker error:", error);
      process.exit(1);
    });
  } catch (error) {
    console.error("Failed to parse daemon arguments:", error);
    process.exit(1);
  }
}
