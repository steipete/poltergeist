import chalk from "chalk";
import { spawn } from "child_process";
import { constants } from "node:os";
import { resolve as resolvePath } from "path";

import type { Target } from "../types.js";
import { poltergeistMessage } from "../utils/ghost.js";
import {
  type LaunchInfo,
  launchInfoForPath,
  LaunchPreparationError,
  prepareLaunchInfo,
} from "../utils/launch.js";
import { isBinaryFresh, resolveBinaryPath } from "./binaries.js";

// Node sets `code` to null when the child dies from a signal. Match
// ChildProcessRunner: 128 + signal number, or 1 when no signal is named.
function childExitStatus(code: number | null, signal: NodeJS.Signals | null): number {
  return code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1);
}

export async function executeStaleWithWarning(
  targetName: string,
  projectRoot: string,
  args: string[],
  options: { verbose: boolean },
): Promise<number> {
  const binaryPath = resolveBinaryPath(targetName, projectRoot);

  if (!binaryPath) {
    console.error(
      chalk.red(poltergeistMessage("error", `Binary not found for target '${targetName}'`)),
    );
    console.error(chalk.yellow("Tried the following locations:"));
    for (const path of [
      resolvePath(projectRoot, targetName),
      resolvePath(projectRoot, `./${targetName}`),
      resolvePath(projectRoot, `./build/${targetName}`),
      resolvePath(projectRoot, `./dist/${targetName}`),
      resolvePath(projectRoot, `./${targetName}.js`),
      resolvePath(projectRoot, `./build/${targetName}.js`),
      resolvePath(projectRoot, `./dist/${targetName}.js`),
    ]) {
      console.error(chalk.gray(`   ${path}`));
    }
    console.error(chalk.yellow("   Try running: poltergeist start"));
    return 1;
  }

  const fresh = await isBinaryFresh(projectRoot, targetName, binaryPath);

  if (!fresh) {
    console.warn(
      chalk.yellow(poltergeistMessage("warning", "⚠ Executing potentially stale binary")),
    );
    console.warn(chalk.yellow("   The binary may be outdated. For fresh builds:"));
    console.warn(chalk.yellow("   pnpm run poltergeist:haunt"));
    console.warn("");
  }

  if (options.verbose) {
    console.log(chalk.gray(poltergeistMessage("info", `Project root: ${projectRoot}`)));
    console.log(chalk.gray(poltergeistMessage("info", `Binary path: ${binaryPath}`)));
    if (!fresh) {
      console.log(
        chalk.yellow(
          poltergeistMessage("warning", "⚠ Status: Executing without build verification"),
        ),
      );
    }
  }

  const freshnessLabel = fresh ? "fresh" : "potentially stale";
  console.log(
    chalk.green(poltergeistMessage("success", `Running binary: ${targetName} (${freshnessLabel})`)),
  );

  return runBinary(targetName, projectRoot, launchInfoForPath(binaryPath, args));
}

export function prepareTargetLaunch(
  target: Target,
  projectRoot: string,
  args: string[],
): LaunchInfo | undefined {
  try {
    return prepareLaunchInfo(target, projectRoot, args);
  } catch (error) {
    if (!(error instanceof LaunchPreparationError)) throw error;
    console.error(chalk.red(poltergeistMessage("error", error.message)));
    if (error.code === "BINARY_NOT_FOUND") {
      console.error(chalk.yellow("   Try running: poltergeist start"));
    }
    return undefined;
  }
}

export function executeTarget(
  target: Target,
  projectRoot: string,
  args: string[],
  options: { verbose: boolean },
): Promise<number> {
  const launch = prepareTargetLaunch(target, projectRoot, args);
  if (!launch) return Promise.resolve(1);
  if (options.verbose) {
    console.log(chalk.green(poltergeistMessage("success", `Running fresh binary: ${target.name}`)));
  }
  return runBinary(target.name, projectRoot, launch);
}

function runBinary(targetName: string, projectRoot: string, launch: LaunchInfo): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(launch.command, launch.commandArgs, {
      stdio: "inherit",
      cwd: projectRoot,
    });
    child.on("error", (error) => {
      reportLaunchError(targetName, launch.binaryPath, error);
      resolve(1);
    });
    child.on("exit", (code, signal) => resolve(childExitStatus(code, signal)));
  });
}

export function reportLaunchError(targetName: string, binaryPath: string, error: Error): void {
  console.error(chalk.red(poltergeistMessage("error", `Failed to execute ${targetName}:`)));
  console.error(chalk.red(`   ${error.message}`));

  if (error.message.includes("ENOENT")) {
    console.error(chalk.yellow("   Tips:"));
    console.error("   • Check if the binary exists and is executable");
    console.error("   • Try running: poltergeist start");
    console.error("   • Verify the output path in your configuration");
  } else if (error.message.includes("EACCES")) {
    console.error(chalk.yellow("   Permission denied:"));
    console.error(`   • Run: chmod +x ${binaryPath}`);
    console.error("   • Check file permissions");
  }
}
