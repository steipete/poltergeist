import { type Command, InvalidArgumentError } from "commander";

export const applyConfigOption = (cmd: Command): Command =>
  cmd.option("-c, --config <path>", "Path to config file");

export const applyTargetOption = (cmd: Command): Command =>
  cmd.option("-t, --target <name>", "Target to build (omit to build all enabled targets)");

export const applyLogLevelOptions = (cmd: Command): Command =>
  cmd
    .option("--verbose", "Enable verbose logging (same as --log-level debug)")
    .option("--log-level <level>", "Set log level (debug, info, warn, error)");

function nonBlank(value: string): string {
  if (!value.trim()) throw new InvalidArgumentError("Value must not be blank.");
  return value;
}

export function validateCliValues(command: Command): void {
  // Only the first positional selects a target or view. Forward polter arguments unchanged.
  command.registeredArguments[0]?.argParser(nonBlank);
  for (const option of command.options) {
    if (!option.required || option.parseArg) continue;
    option.argParser((value) => {
      // Commander consumes the next flag as the required value, even for --dry-run.
      if (value === "--" || /^--?[a-z]/i.test(value)) {
        throw new InvalidArgumentError("Option requires a value before the next flag.");
      }
      if (
        option.long === "--days" &&
        value.trim() &&
        (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value)))
      ) {
        throw new InvalidArgumentError("Expected a non-negative whole number of days.");
      }
      return nonBlank(value);
    });
  }
}
