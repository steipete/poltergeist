import { Command } from "commander";
import { expect, it } from "vitest";
import {
  configurePolterCommand,
  getPolterDescription,
  parsePolterOptions,
} from "../src/cli-shared/polter-command.js";

function parse(args: string[]) {
  const command = configurePolterCommand(
    new Command("polter").argument("[args...]").exitOverride(),
  );
  command.parse(args, { from: "user" });
  return { options: parsePolterOptions(command.opts()), args: command.args };
}

it("uses the shared description and defaults", () => {
  expect(getPolterDescription()).toBe("Execute fresh binaries managed by Poltergeist");
  expect(parse([]).options).toEqual({
    timeout: 300_000,
    force: false,
    noWait: false,
    verbose: false,
    showLogs: true,
    logLines: 5,
    watch: false,
    restartSignal: "SIGINT",
    restartDelay: 250,
  });
});

it.each([
  ["-t", "-f", "-n", "-w"],
  ["--timeout", "--force", "--no-wait", "--watch"],
])("parses %s and forwards target options", (timeout, force, noWait, watch) => {
  const { options, args } = parse([
    timeout,
    "5000",
    force,
    noWait,
    watch,
    "--verbose",
    "--no-logs",
    "--log-lines",
    "25",
    "--restart-signal",
    "SIGTERM",
    "--restart-delay",
    "750",
    "app",
    "--target-flag",
    "hello",
  ]);
  expect(options).toEqual({
    timeout: 5000,
    force: true,
    noWait: true,
    verbose: true,
    showLogs: false,
    logLines: 25,
    watch: true,
    restartSignal: "SIGTERM",
    restartDelay: 750,
  });
  expect(args).toEqual(["app", "--target-flag", "hello"]);
});
