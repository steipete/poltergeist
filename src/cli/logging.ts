import chalk from "chalk";
import { createReadStream, readFileSync, type Stats, statSync, watchFile } from "fs";
import { createInterface } from "readline";
import { ghost } from "../utils/ghost.js";

export interface LogEntry {
  timestamp: string;
  level: string;
  message: string;
  target?: string;
  [key: string]: unknown;
}

type ParsedLog = { entry?: LogEntry };

function isLogEntry(value: unknown): value is LogEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.timestamp === "string" &&
    typeof entry.level === "string" &&
    typeof entry.message === "string" &&
    (entry.target === undefined || typeof entry.target === "string")
  );
}

export function parseLogLine(line: string, targetFilter?: string): ParsedLog {
  // Daemon lines are an ISO or clock timestamp, then a level. Compiler output
  // does not use that shape and must stay visible.
  const plainTextMatch = line.match(
    /^(\d{4}-\d{2}-\d{2}T\S+|\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(debug|info|warn|warning|error|fatal)\s*:\s*(?:\[([^\]]+)\]\s*)?(.*)$/i,
  );

  if (plainTextMatch) {
    const [, timestamp, level, target, message] = plainTextMatch;
    if (targetFilter && target && target !== targetFilter) {
      return {};
    }
    return {
      entry: {
        timestamp,
        level: level.toLowerCase(),
        message: message.trim(),
        target: target || targetFilter,
      },
    };
  }

  if (line.startsWith("{")) {
    try {
      const entry: unknown = JSON.parse(line);
      if (isLogEntry(entry)) {
        if (targetFilter && entry.target && entry.target !== targetFilter) {
          return {};
        }
        return { entry };
      }
    } catch {
      // A line that starts with "{" but is not daemon JSON is still build output.
    }
  }

  return {
    entry: {
      timestamp: "",
      level: "build",
      message: line,
      ...(targetFilter ? { target: targetFilter } : {}),
    },
  };
}

// Display logs with formatting and filtering
export async function displayLogs(
  logFile: string,
  options: {
    target?: string;
    lines: string;
    follow?: boolean;
    json?: boolean;
  },
): Promise<void> {
  const maxLines = Number.parseInt(options.lines, 10);

  if (options.follow) {
    await followLogs(logFile, options.target, options.json);
    return;
  }

  // Read and parse log entries
  const logEntries = await readLogEntries(logFile, options.target, maxLines);

  if (!options.json && logEntries.length === 0) {
    if (options.target) {
      console.log(chalk.yellow(`No logs found for target: ${options.target}`));
    } else {
      console.log(chalk.yellow("No logs found"));
    }
    return;
  }

  // Display logs
  if (options.json) {
    console.log(JSON.stringify(logEntries, null, 2));
  } else {
    console.log(chalk.cyan(`${ghost.brand()} Poltergeist Logs`));
    console.log(chalk.gray("═".repeat(50)));
    logEntries.forEach(formatLogEntry);
  }
}

// Read and parse log entries from file
export async function readLogEntries(
  logFile: string,
  targetFilter?: string,
  maxLines?: number,
): Promise<LogEntry[]> {
  const content = readFileSync(logFile, "utf-8");
  const lines = content
    .trim()
    .split("\n")
    .filter((line) => line.trim());

  const entries: LogEntry[] = [];

  for (const line of lines) {
    const { entry } = parseLogLine(line, targetFilter);
    if (entry) {
      entries.push(entry);
    }
  }

  // Return last N lines if maxLines specified
  if (maxLines && entries.length > maxLines) {
    return entries.slice(-maxLines);
  }

  return entries;
}

// Format a single log entry for display
export function formatLogEntry(entry: LogEntry): void {
  // Handle timestamp - Pino gives us HH:mm:ss format, so use it directly
  const timestamp =
    entry.timestamp === ""
      ? ""
      : entry.timestamp.includes(":")
        ? entry.timestamp
        : new Date(entry.timestamp).toLocaleString();
  const level = formatLogLevel(entry.level);
  const target = entry.target ? chalk.blue(`[${entry.target}]`) : "";
  const message = entry.message;

  console.log(`${chalk.gray(timestamp)} ${level} ${target} ${message}`);

  // Show additional metadata if present
  const metadata: Record<string, unknown> = { ...entry };
  delete metadata.timestamp;
  delete metadata.level;
  delete metadata.message;
  delete metadata.target;

  const metadataKeys = Object.keys(metadata);
  if (metadataKeys.length > 0 && metadataKeys.some((key) => metadata[key] !== undefined)) {
    console.log(chalk.gray(`  ${JSON.stringify(metadata)}`));
  }
}

// Format log level with colors
export function formatLogLevel(level: string): string {
  switch (level.toLowerCase()) {
    case "error":
      return chalk.red("ERROR");
    case "warn":
      return chalk.yellow("WARN ");
    case "info":
      return chalk.cyan("INFO ");
    case "debug":
      return chalk.gray("DEBUG");
    case "success":
      return chalk.green("SUCCESS");
    default:
      return chalk.white(level.padEnd(5).toUpperCase());
  }
}

// ino is 0 when the platform cannot report it. birthtime is not part of the
// identity when ino is real: on Linux the first write moves ctime away from
// birthtime and would look like a different file.
function logFileIdentity(stat: Stats): string {
  if (stat.ino !== 0) {
    return `${stat.dev}:${stat.ino}`;
  }
  const birth = stat.birthtimeMs !== 0 ? String(stat.birthtimeMs) : "0";
  return `${stat.dev}:0:${birth}`;
}

// Follow logs in real-time
export async function followLogs(
  logFile: string,
  targetFilter?: string,
  jsonOutput?: boolean,
): Promise<void> {
  const initialStat = statSync(logFile);
  let fileSize = initialStat.size;
  let identity = logFileIdentity(initialStat);
  let reportedMissing = false;

  if (!jsonOutput) {
    console.log(
      chalk.cyan(`${ghost.brand()} Following Poltergeist logs... (Press Ctrl+C to exit)`),
    );
    if (targetFilter) {
      console.log(chalk.gray(`Target: ${targetFilter}`));
    }
    console.log(chalk.gray("═".repeat(50)));
  }
  // Display existing logs first
  const existingEntries = await readLogEntries(logFile, targetFilter, 20);
  if (jsonOutput) {
    for (const entry of existingEntries) {
      console.log(JSON.stringify(entry));
    }
  } else {
    for (const entry of existingEntries) {
      formatLogEntry(entry);
    }
  }

  // Watch for new log entries. A build reopens the capture with flags "w",
  // so the next log can shrink or be replaced without ever growing past the old offset.
  watchFile(logFile, { interval: 500 }, (curr) => {
    // A missing path is not a shrink. Clearing the offset here makes the
    // recreated file replay from the start even when it only grew.
    if (curr.nlink === 0) {
      if (!reportedMissing) {
        reportedMissing = true;
        console.error(
          chalk.red(`Failed to read log: ENOENT: no such file or directory, open '${logFile}'`),
        );
      }
      return;
    }
    reportedMissing = false;
    const nextIdentity = logFileIdentity(curr);
    const replaced = nextIdentity !== identity;
    const shrunk = curr.size < fileSize;
    if (!replaced && !shrunk && curr.size <= fileSize) {
      return;
    }

    const start = replaced || shrunk ? 0 : fileSize;
    fileSize = curr.size;
    identity = nextIdentity;

    const stream = createReadStream(logFile, {
      start,
      encoding: "utf-8",
    });
    const rl = createInterface({
      input: stream,
      crlfDelay: Number.POSITIVE_INFINITY,
    });

    // readline re-emits the stream error. One listener still crashes follow.
    let reported = false;
    const reportReadError = (error: Error): void => {
      if (reported) return;
      reported = true;
      console.error(chalk.red(`Failed to read log: ${error.message}`));
    };
    stream.on("error", reportReadError);
    rl.on("error", reportReadError);

    rl.on("line", (line) => {
      if (!line.trim()) return;

      const { entry } = parseLogLine(line, targetFilter);
      if (!entry) return;

      if (jsonOutput) {
        console.log(JSON.stringify(entry));
      } else {
        formatLogEntry(entry);
      }
    });
  });

  // Keep process alive
  return new Promise(() => {
    // This promise never resolves to keep the follow active
    // User exits with Ctrl+C
  });
}
