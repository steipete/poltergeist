import { Command } from "commander";
import { expect, it } from "vitest";
import { registerCliCommands } from "../../src/cli/commands/index.js";
import { HELP_GROUPS } from "../../src/cli/help.js";

const program = new Command();
registerCliCommands(program);

it("preserves every command, alias and option spelling", () => {
  const config = "-c, --config <path>";
  const target = "-t, --target <name>";
  const daemon = ["--log-level <level>", "--verbose", config, "-f, --foreground", target];
  const registered = Object.fromEntries(
    program.commands.map((command) => [
      [command.name(), ...command.aliases()].join("/"),
      command.options.map((option) => option.flags).sort(),
    ]),
  );

  expect(registered).toEqual({
    "haunt/start": daemon,
    "stop/rest": [config],
    restart: daemon,
    build: ["--json", "--verbose", config, "-f, --force"],
    pause: [config],
    resume: [config],
    panel: ["--git-mode <mode>", "--script-events", "--verbose", config],
    status: ["--git-mode <mode>", "--json", "--verbose", config, target],
    logs: ["--json", "-C, --channel <name>", config, "-f, --follow", "-t, --tail <number>"],
    wait: ["--json", config, "-t, --timeout <seconds>"],
    init: [
      "--auto",
      "--build-dir <dir>",
      "--cmake",
      "--cmake-no-configure",
      "--dry-run",
      "--generator <gen>",
      "--no-auto-add",
      "--preset <name>",
    ],
    list: [config],
    clean: ["--dry-run", "--json", "-a, --all", "-d, --days <number>"],
    polter: [
      "--log-lines <number>",
      "--no-logs",
      "--restart-delay <ms>",
      "--restart-signal <signal>",
      "--verbose",
      "-f, --force",
      "-n, --no-wait",
      "-t, --timeout <ms>",
      "-w, --watch",
    ],
    version: [],
  });
  expect(program.commands).toHaveLength(Object.keys(registered).length);
});

it("resolves the names and aliases advertised together in help to the same command", () => {
  for (const command of HELP_GROUPS.flatMap((group) => group.commands)) {
    const match = program.commands.find(
      (item) => item.name() === command.name || item.aliases().includes(command.name),
    );
    expect(match, command.name).toBeDefined();
    expect([match?.name(), ...(match?.aliases() ?? [])].sort()).toEqual(
      [command.name, ...(command.aliases ?? [])].sort(),
    );
  }
});

it("rejects blank scopes and missing values before any action can run", () => {
  for (const cmd of program.commands) {
    const invalid = cmd.options
      .filter((option) => option.required)
      .flatMap((option) =>
        [[""], [" \t"], [], ["--help"]].map((values) => [option.long!, ...values]),
      );
    if (cmd.name() === "clean") invalid.push(["--days", "-1"], ["--days", "0oops"]);
    if (cmd.registeredArguments.length) invalid.push([""], [" \t"]);
    for (const args of invalid) {
      const cli = new Command().exitOverride().configureOutput({ writeErr: () => {} });
      registerCliCommands(cli);
      const child = cli.commands.find((item) => item.name() === cmd.name())!;
      child.action(() => {
        throw new Error("unexpected action");
      });
      expect(
        () => cli.parse([cmd.name(), ...args], { from: "user" }),
        JSON.stringify([cmd.name(), ...args]),
      ).toThrow(/whole number|blank|argument missing|expected argument|requires a value/);
    }
  }
});

it("preserves attached dash-prefixed target names without accepting a missing value", () => {
  for (const name of ["status", "haunt", "restart"]) {
    for (const flag of ["--target=-app", "-t-app", "--target=--help"]) {
      const cli = new Command().exitOverride().configureOutput({ writeErr: () => {} });
      registerCliCommands(cli);
      const child = cli.commands.find((item) => item.name() === name)!;
      let target: string | undefined;
      child.action(() => {
        target = child.opts<{ target: string }>().target;
      });
      cli.parse([name, flag], { from: "user" });
      expect(target).toBe(flag === "--target=--help" ? "--help" : "-app");
      expect(() => cli.parse([name, flag, "--target", "--help"], { from: "user" })).toThrow(
        /requires a value/,
      );
    }
  }
});
