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
