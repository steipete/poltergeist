#!/usr/bin/env node

import { Command } from "commander";
import {
  configurePolterCommand,
  getPolterDescription,
  parsePolterOptions,
  setupPolterErrorHandling,
} from "./cli-shared/polter-command.js";
import { validateCliValues } from "./cli/options.js";
import { PACKAGE_INFO } from "./cli/version.js";
import { showPolterHelp } from "./polter/help.js";
import { runWrapper } from "./polter/runner.js";
import { isMainModule, isPolterEntrypoint } from "./utils/paths.js";

export { isBinaryFresh, resolveBinaryPath } from "./polter/binaries.js";
export { runWrapper };

if (process.argv[1] && (isMainModule() || isPolterEntrypoint(process.argv[1]))) {
  const program = new Command();

  const polterCommand = program
    .name("polter")
    .description(getPolterDescription())
    .version(PACKAGE_INFO.version, "-v, --version", "output the version number")
    .argument("[target]", "Name of the target to run")
    .argument("[args...]", "Arguments to pass to the target executable")
    .helpOption(false)
    .option("-h, --help", "Show help for polter");

  configurePolterCommand(polterCommand);
  validateCliValues(polterCommand);

  polterCommand.action(async (target: string | undefined, args: string[], options) => {
    const parsedOptions = parsePolterOptions(options);
    if (parsedOptions.help || !target) {
      await showPolterHelp();
      process.exit(0);
    }
    await runWrapper(target, args, parsedOptions);
  });

  setupPolterErrorHandling();

  program.parse();
}
