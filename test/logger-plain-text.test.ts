import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLogLine } from "../src/cli/logging.js";
import { createLogger, createTargetLogger, SimpleLogger } from "../src/logger.js";
import { FileSystemUtils } from "../src/utils/filesystem.js";

describe("plain text log files", () => {
  const project = "/Users/test/my-project";
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "poltergeist-logs-"));
    vi.stubEnv("POLTERGEIST_STATE_DIR", dir);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  it("shares the state hash across targets and separates log files", () => {
    const state = FileSystemUtils.generateStateFileName(project, "debug-build");
    const log = FileSystemUtils.generateLogFileName(project, "debug-build");
    expect(log).toMatch(/^my-project-[a-f0-9]{8}-debug-build\.log$/);
    expect(log).toBe(state.replace(".state", ".log"));
    expect(FileSystemUtils.getLogFilePath(project, "release")).toBe(
      join(dir, log.replace("debug-build", "release")),
    );
  });

  it("produces target-tagged entries that the CLI can filter", async () => {
    const path = join(dir, "nested", "build.log");
    const base = new SimpleLogger(undefined, "info", path);
    const frontend = createTargetLogger(base, "web");
    const backend = createTargetLogger(base, "api");
    frontend.info("Building", { file: "a.ts" });
    backend.error("Failed");
    frontend.warn("Warning");
    base.info("All done");
    base.flush();

    await vi.waitFor(async () => {
      const lines = (await readFile(path, "utf8")).trimEnd().split("\n");
      expect(lines).toHaveLength(4);
      for (const line of lines) expect(line).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      expect(lines[3]).not.toContain("[");
      expect(lines.map((line) => parseLogLine(line, "web").entry?.message)).toEqual([
        "Building",
        undefined,
        "Warning",
        "All done",
      ]);
      expect(parseLogLine(lines[1], "api").entry).toMatchObject({
        target: "api",
        level: "error",
        message: "Failed",
      });
    });
  });

  it("uses the configured target and level without writing metadata or ANSI colors", async () => {
    const path = FileSystemUtils.getLogFilePath(project, "app");
    const logger = createLogger(path, "info", "app");
    logger.debug("hidden");
    logger.info("Building", { file: "a.ts" });
    logger.success("Built");
    if (logger instanceof SimpleLogger) logger.flush();
    await vi.waitFor(async () => {
      const lines = (await readFile(path, "utf8")).trimEnd().split("\n");
      expect(lines.map((line) => line.slice(25))).toEqual([
        "INFO : [app] Building",
        "INFO : [app] ✅ Built",
      ]);
    });
  });
});
