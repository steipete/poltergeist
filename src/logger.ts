import chalk from "chalk";
import { createWriteStream, existsSync, mkdirSync, type WriteStream } from "fs";
import { dirname } from "path";

// Bun provides require in standalone binaries. Node ESM uses SimpleLogger.
let logtape: typeof import("@logtape/logtape") | undefined;
if (typeof require === "function") {
  try {
    logtape = require("@logtape/logtape");
  } catch {
    // Some standalone builds omit the console backend.
  }
}

export interface Logger {
  info(message: string, metadata?: unknown): void;
  error(message: string, metadata?: unknown): void;
  warn(message: string, metadata?: unknown): void;
  debug(message: string, metadata?: unknown): void;
  success(message: string, metadata?: unknown): void;
}

const levels = ["debug", "info", "warn", "error"];

class LogTapeLogger implements Logger {
  constructor(
    private readonly logger: import("@logtape/logtape").Logger,
    private readonly logLevel: string,
    private readonly targetName?: string,
  ) {}

  private write(
    level: "info" | "warn" | "error" | "debug",
    message: string,
    metadata: unknown,
  ): void {
    if (levels.indexOf(level) < levels.indexOf(this.logLevel)) return;
    const target = this.targetName ? `${chalk.blue(`[${this.targetName}]`)} ` : "";
    this.logger[level](`👻 ${target}${message}`, { target: this.targetName, metadata });
  }

  info(message: string, metadata?: unknown): void {
    this.write("info", message, metadata);
  }

  error(message: string, metadata?: unknown): void {
    this.write("error", message, metadata);
  }

  warn(message: string, metadata?: unknown): void {
    this.write("warn", message, metadata);
  }

  debug(message: string, metadata?: unknown): void {
    this.write("debug", message, metadata);
  }

  success(message: string, metadata?: unknown): void {
    this.write("info", `✅ ${message}`, metadata);
  }
}

export class SimpleLogger implements Logger {
  private readonly logStream?: WriteStream;

  constructor(
    private readonly targetName?: string,
    private readonly logLevel: string = "info",
    logFile?: string,
  ) {
    if (logFile) {
      try {
        const dir = dirname(logFile);
        if (!existsSync(dir)) {
          mkdirSync(dir, { recursive: true });
        }
        // Clear the log file for this target (one build = one log)
        this.logStream = createWriteStream(logFile, { flags: "w" });
        this.logStream.on("error", (error: unknown) => {
          if (process.env.POLTERGEIST_DEBUG_LOGGER === "true") {
            console.error("Logger stream error:", error);
          }
        });
      } catch {
        // Console logging stays available if the directory is not writable.
      }
    }
  }

  private formatMessage(level: string, message: string): string {
    const ghost = "👻";
    const time = new Date().toLocaleTimeString("en-US", { hour12: false });
    const target = this.targetName ? ` [${this.targetName}]` : "";
    return `${ghost} [${time}] ${level.toUpperCase()}:${target} ${message}`;
  }

  private writeToFile(level: string, message: string): void {
    if (this.logStream) {
      const timestamp = new Date().toISOString();
      const levelStr = level.toUpperCase().padEnd(5);
      const target = this.targetName ? `[${this.targetName}] ` : "";
      this.logStream.write(`${timestamp} ${levelStr}: ${target}${message}\n`);
    }
  }

  public flush(): void {
    this.logStream?.end();
  }

  private write(
    level: "info" | "warn" | "error" | "debug",
    message: string,
    metadata: unknown,
    color?: (text: string) => string,
  ): void {
    if (levels.indexOf(level) < levels.indexOf(this.logLevel)) return;
    const channel = level === "warn" || level === "error" ? level : "log";
    const formatted = this.formatMessage(level, message);
    console[channel](color ? color(formatted) : formatted);
    if (metadata) console[channel](metadata);
    this.writeToFile(level, message);
  }

  info(message: string, metadata?: unknown): void {
    this.write("info", message, metadata);
  }

  error(message: string, metadata?: unknown): void {
    this.write("error", message, metadata, chalk.red);
  }

  warn(message: string, metadata?: unknown): void {
    this.write("warn", message, metadata, chalk.yellow);
  }

  debug(message: string, metadata?: unknown): void {
    this.write("debug", message, metadata, chalk.gray);
  }

  success(message: string, metadata?: unknown): void {
    this.write("info", `✅ ${message}`, metadata, chalk.green);
  }
}

export function createLogger(logFile?: string, logLevel?: string, targetName?: string): Logger {
  const level = logLevel || "info";

  const isTestEnv =
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.VITEST_POOL_ID) ||
    Boolean(process.env.VITEST_WORKER_ID) ||
    process.argv.some((arg) => arg.includes("vitest"));
  // The bundled LogTape core only supplies the console sink. File logs use the
  // plain text format consumed by the CLI and menu bar app.
  if (!logFile && logtape && !isTestEnv) {
    try {
      const { configureSync, getLogger, getConsoleSink } = logtape;
      const sink = getConsoleSink({
        formatter: (record) => {
          const ghost = "👻";
          const time = new Date().toLocaleTimeString("en-US", { hour12: false });
          const level = record.level.toUpperCase().padEnd(5);
          const category = record.category.join("/");
          return `${ghost} [${time}] ${level} [${category}] ${record.message.join("")}`;
        },
      });
      // LogTape shares this category across instances. Each wrapper filters its own messages.
      configureSync({
        sinks: { console: sink },
        filters: {},
        loggers: [{ category: ["poltergeist"], lowestLevel: "debug", sinks: ["console"] }],
        reset: true,
      });

      const logger = getLogger(["poltergeist"]);
      return new LogTapeLogger(logger, level, targetName);
    } catch {
      // Fall back to SimpleLogger if LogTape configuration fails
    }
  }

  return new SimpleLogger(targetName, level, logFile);
}

export class TargetLogger implements Logger {
  constructor(
    private readonly logger: Logger,
    private readonly targetName?: string,
  ) {}

  private formatMessage(message: string): string {
    const target = this.targetName ? `[${this.targetName}] ` : "";
    return `${target}${message}`;
  }

  info(message: string, metadata?: unknown): void {
    this.logger.info(this.formatMessage(message), metadata);
  }

  error(message: string, metadata?: unknown): void {
    this.logger.error(this.formatMessage(message), metadata);
  }

  warn(message: string, metadata?: unknown): void {
    this.logger.warn(this.formatMessage(message), metadata);
  }

  debug(message: string, metadata?: unknown): void {
    this.logger.debug(this.formatMessage(message), metadata);
  }

  success(message: string, metadata?: unknown): void {
    this.logger.success(this.formatMessage(message), metadata);
  }
}

export function createTargetLogger(baseLogger: Logger, targetName: string): Logger {
  return new TargetLogger(baseLogger, targetName);
}

export function createConsoleLogger(): {
  info: (message: string) => void;
  error: (message: string) => void;
  warn: (message: string) => void;
  success: (message: string) => void;
} {
  const ghost = "👻";

  return {
    info: (message: string) => console.log(`${ghost} ${chalk.cyan("[Poltergeist]")} ${message}`),
    error: (message: string) => console.error(`${ghost} ${chalk.red("[Poltergeist]")} ${message}`),
    warn: (message: string) => console.warn(`${ghost} ${chalk.yellow("[Poltergeist]")} ${message}`),
    success: (message: string) =>
      console.log(`${ghost} ${chalk.green("[Poltergeist]")} ${message}`),
  };
}
