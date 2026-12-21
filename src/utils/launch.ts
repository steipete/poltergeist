import { existsSync } from "fs";
import { resolve as resolvePath } from "path";
import type { Target } from "../types.js";

export type LaunchErrorCode = "NO_OUTPUT_PATH" | "BINARY_NOT_FOUND";

export interface LaunchInfo {
  command: string;
  commandArgs: string[];
  binaryPath: string;
}

export class LaunchPreparationError extends Error {
  public readonly code: LaunchErrorCode;
  public readonly targetName: string;
  public readonly binaryPath?: string;

  constructor(code: LaunchErrorCode, targetName: string, binaryPath?: string) {
    const message =
      code === "NO_OUTPUT_PATH"
        ? `Target '${targetName}' does not have an output path`
        : `Binary not found: ${binaryPath ?? "<unknown>"}`;
    super(message);
    this.code = code;
    this.targetName = targetName;
    this.binaryPath = binaryPath;
  }
}

export function prepareLaunchInfo(target: Target, projectRoot: string, args: string[]): LaunchInfo {
  if (!("outputPath" in target) || !target.outputPath) {
    throw new LaunchPreparationError("NO_OUTPUT_PATH", target.name);
  }

  const binaryPath = resolvePath(projectRoot, target.outputPath);
  if (!existsSync(binaryPath)) {
    throw new LaunchPreparationError("BINARY_NOT_FOUND", target.name, binaryPath);
  }

  return launchInfoForPath(binaryPath, args);
}

export function launchInfoForPath(binaryPath: string, args: string[]): LaunchInfo {
  const lower = binaryPath.toLowerCase();
  let interpreter: string | undefined;
  if (/\.(?:c|m)?js$/.test(lower)) interpreter = "node";
  else if (lower.endsWith(".py")) interpreter = "python";
  else if (lower.endsWith(".sh")) interpreter = "sh";

  return interpreter
    ? { command: interpreter, commandArgs: [binaryPath, ...args], binaryPath }
    : { command: binaryPath, commandArgs: args, binaryPath };
}
