import chalk from "chalk";

export interface CommandInfo {
  name: string;
  aliases?: string[];
  description: string;
  args?: string;
}

export interface CommandGroup {
  title: string;
  commands: CommandInfo[];
}

export interface OptionInfo {
  flags: string;
  description: string;
}

export interface ExampleInfo {
  command: string;
  description?: string;
}

export function header(title: string, tagline: string): string {
  return `👻 ${chalk.cyan(`${title} - ${tagline}`)}`;
}

export function sectionTitle(title: string): string {
  return chalk.yellow(title.toUpperCase());
}

export function usage(programName: string, usageText: string): string {
  const lines = [sectionTitle("Usage"), `  $ ${programName} ${usageText}`];
  return lines.join("\n");
}

function commandLabel(cmd: CommandInfo): string {
  const names = cmd.aliases ? `${cmd.name}, ${cmd.aliases.join(", ")}` : cmd.name;
  return cmd.args ? `${names} ${cmd.args}` : names;
}

export function formatCommand(cmd: CommandInfo, padTo = 25): string {
  return `  ${commandLabel(cmd).padEnd(padTo)} ${chalk.gray(cmd.description)}`;
}

function commandLines(list: CommandInfo[]): string[] {
  const longest = Math.max(...list.map((cmd) => commandLabel(cmd).length));
  const width = Math.min(longest + 2, 30);
  return list.map((cmd) => formatCommand(cmd, width));
}

export function commandGroups(groups: CommandGroup[]): string {
  const lines = [sectionTitle("Commands")];
  for (const group of groups) {
    if (group.title) lines.push(`  ${chalk.white(group.title)}`);
    lines.push(...commandLines(group.commands), "");
  }
  return lines.join("\n").trimEnd();
}

export function commands(commandList: CommandInfo[]): string {
  return [sectionTitle("Commands"), ...commandLines(commandList)].join("\n");
}

export function options(optionList: OptionInfo[]): string {
  const lines: string[] = [sectionTitle("Options")];

  const maxWidth = Math.max(...optionList.map((opt) => opt.flags.length));
  const padTo = Math.min(maxWidth + 2, 30);

  for (const opt of optionList) {
    lines.push(`  ${opt.flags.padEnd(padTo)} ${chalk.gray(opt.description)}`);
  }

  return lines.join("\n");
}

export function examples(programName: string, exampleList: ExampleInfo[]): string {
  const lines: string[] = [sectionTitle("Examples")];

  for (const example of exampleList) {
    lines.push(`  $ ${programName} ${example.command}`);
    if (example.description) {
      lines.push(`    ${chalk.gray(example.description)}`);
    }
  }

  return lines.join("\n");
}

export function formatHelp(config: {
  title: string;
  tagline: string;
  programName: string;
  usage: string;
  commands?: CommandInfo[];
  commandGroups?: CommandGroup[];
  options: OptionInfo[];
  examples?: ExampleInfo[];
  additionalSections?: { title: string; content: string }[];
}): string {
  const sections = [header(config.title, config.tagline), usage(config.programName, config.usage)];
  if (config.commandGroups?.length) sections.push(commandGroups(config.commandGroups));
  else if (config.commands?.length) sections.push(commands(config.commands));
  for (const section of config.additionalSections ?? []) {
    sections.push(`${sectionTitle(section.title)}\n${section.content}`);
  }
  sections.push(options(config.options));
  if (config.examples?.length) sections.push(examples(config.programName, config.examples));
  return sections.join("\n\n");
}
