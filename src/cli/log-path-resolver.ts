import { existsSync } from "fs";
import path from "path";
import type { PoltergeistConfig, Target } from "../types.js";
import { FileSystemUtils } from "../utils/filesystem.js";
import {
  DEFAULT_LOG_CHANNEL,
  normalizeLogChannels,
  sanitizeLogChannel,
} from "../utils/log-channels.js";

export interface ResolveLogPathOptions {
  config: PoltergeistConfig;
  projectRoot: string;
  targetName?: string;
  channel?: string;
}

export interface ResolvedLogPath {
  logFile?: string;
  target?: string;
  usedFallback: boolean;
  channel: string;
}

export const resolveLogPath = (input: ResolveLogPathOptions): ResolvedLogPath => {
  const channel = sanitizeLogChannel(input.channel ?? DEFAULT_LOG_CHANNEL);
  const { config, projectRoot } = input;
  let target = input.targetName;

  if (!target) {
    const enabledTargets = config.targets.filter((t) => t.enabled !== false);
    if (enabledTargets.length === 1) {
      target = enabledTargets[0].name;
    }
  }

  // Try target-specific log file if configured
  const targetConfig: Target | undefined = target
    ? config.targets.find((t) => t.name === target)
    : undefined;

  const resolveConfigLogPath = (): string | undefined => {
    if (!targetConfig) return undefined;
    if ("logPath" in targetConfig && typeof targetConfig.logPath === "string") {
      return targetConfig.logPath;
    }
    if ("outputPath" in targetConfig && targetConfig.outputPath)
      return `${targetConfig.outputPath}.log`;
    return undefined;
  };

  const candidateLogFiles: Array<string | undefined> = [];

  // Existing filenames hyphen-join target and channel, so app/test can alias
  // app-test/build (or another target's declared channel). Such a path cannot
  // identify the requested stream; keep same-target/global fallbacks instead.
  const channelLogPath = target
    ? FileSystemUtils.getLogFilePath(projectRoot, target, channel)
    : undefined;
  const channelPathCollides =
    channel !== DEFAULT_LOG_CHANNEL &&
    config.targets.some(
      (other) =>
        other.name !== target &&
        normalizeLogChannels(other.logChannels).some(
          (otherChannel) =>
            FileSystemUtils.getLogFilePath(projectRoot, other.name, otherChannel) ===
            channelLogPath,
        ),
    );

  // Explicit channel logs take precedence over legacy build-only paths.
  if (target && channel !== DEFAULT_LOG_CHANNEL && !channelPathCollides) {
    candidateLogFiles.push(channelLogPath);
  }

  const targetLogPath = resolveConfigLogPath();
  if (target && targetLogPath) {
    candidateLogFiles.push(
      targetLogPath.startsWith("~/")
        ? targetLogPath.replace("~", process.env.HOME || "")
        : path.isAbsolute(targetLogPath)
          ? targetLogPath
          : path.join(projectRoot, targetLogPath),
    );
  }

  if (target) {
    if (!channelPathCollides) candidateLogFiles.push(channelLogPath);
    candidateLogFiles.push(path.join(projectRoot, `${target}.log`));
    candidateLogFiles.push(path.join(projectRoot, `.poltergeist-${target}.log`));
  }

  // Global fallbacks
  candidateLogFiles.push(
    config.logging?.file ? path.resolve(projectRoot, config.logging.file) : undefined,
  );
  candidateLogFiles.push(path.join(projectRoot, ".poltergeist.log"));

  const logFile = [...new Set(candidateLogFiles)].find((file) => file && existsSync(file));
  return {
    logFile,
    target,
    usedFallback: Boolean(logFile && target && logFile !== targetLogPath),
    channel,
  };
};
