import chalk from "chalk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createConsoleLogger,
  createTargetLogger,
  SimpleLogger,
  TargetLogger,
} from "../src/logger.js";

describe("console logging", () => {
  const previousColorLevel = chalk.level;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2025, 5, 3, 12, 34, 56));
    chalk.level = 1;
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    chalk.level = previousColorLevel;
    vi.restoreAllMocks();
  });

  it.each([
    ["debug", 3, 1, 1],
    ["info", 2, 1, 1],
    ["warn", 0, 1, 1],
    ["error", 0, 0, 1],
  ] as const)("filters messages below %s", (level, log, warn, error) => {
    const logger = new SimpleLogger("test", level);
    logger.debug("Debug");
    logger.info("Info");
    logger.success("Done");
    logger.warn("Warning");
    logger.error("Error");
    expect(console.log).toHaveBeenCalledTimes(log);
    expect(console.warn).toHaveBeenCalledTimes(warn);
    expect(console.error).toHaveBeenCalledTimes(error);
  });

  it("prints metadata separately and only adds a target when requested", () => {
    const metadata = { action: "build" };
    new SimpleLogger().info("Starting", metadata);
    new SimpleLogger("api").info("Done");
    expect(console.log).toHaveBeenCalledTimes(3);
    expect(console.log).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/^👻 \[\d{2}:\d{2}:\d{2}\] INFO: Starting$/),
    );
    expect(console.log).toHaveBeenNthCalledWith(2, metadata);
    expect(console.log).toHaveBeenNthCalledWith(3, expect.stringMatching(/INFO: \[api\] Done$/));
  });

  it("colors messages by severity and marks successes", () => {
    const logger = new SimpleLogger(undefined, "debug");
    logger.debug("Debug");
    logger.success("Done");
    logger.warn("Warning");
    logger.error("Error");
    const output = vi.mocked(console.log).mock.calls[0][0];
    const prefix = "👻 [12:34:56] ";
    expect(output).toBe(chalk.gray(prefix + "DEBUG: Debug"));
    expect(console.log).toHaveBeenCalledWith(chalk.green(prefix + "INFO: ✅ Done"));
    expect(console.warn).toHaveBeenCalledWith(chalk.yellow(prefix + "WARN: Warning"));
    expect(console.error).toHaveBeenCalledWith(chalk.red(prefix + "ERROR: Error"));
  });

  it("uses the CLI prefix and routes errors and warnings to stderr", () => {
    const logger = createConsoleLogger();
    logger.info("Starting");
    logger.success("Done");
    logger.warn("Warning");
    logger.error("Failed");
    expect(console.log).toHaveBeenCalledWith(`👻 ${chalk.cyan("[Poltergeist]")} Starting`);
    expect(console.log).toHaveBeenCalledWith(`👻 ${chalk.green("[Poltergeist]")} Done`);
    expect(console.warn).toHaveBeenCalledWith(`👻 ${chalk.yellow("[Poltergeist]")} Warning`);
    expect(console.error).toHaveBeenCalledWith(`👻 ${chalk.red("[Poltergeist]")} Failed`);
  });
});

describe("target logging", () => {
  it.each(["info", "success", "warn", "error", "debug"] as const)(
    "forwards %s with the target and unchanged metadata",
    (level) => {
      const base = {
        info: vi.fn(),
        success: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      };
      const metadata = ["changed.ts"];
      createTargetLogger(base, "app")[level]("message", metadata);
      new TargetLogger(base)[level]("untagged", "source");
      expect(base[level].mock.calls).toEqual([
        ["[app] message", metadata],
        ["untagged", "source"],
      ]);
    },
  );
});
