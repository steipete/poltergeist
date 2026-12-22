import type { Command } from "commander";
import { validateCliValues } from "../options.js";
import { registerDaemonCommands } from "./daemon.js";
import { registerPolterCommand } from "./polter.js";
import { registerProjectCommands } from "./project.js";
import { registerStatusCommands } from "./status.js";
import { registerVersionCommand } from "./version.js";

export function registerCliCommands(program: Command): void {
  registerDaemonCommands(program);
  registerStatusCommands(program);
  registerProjectCommands(program);
  registerPolterCommand(program);
  registerVersionCommand(program);
  for (const command of program.commands) validateCliValues(command);
}
