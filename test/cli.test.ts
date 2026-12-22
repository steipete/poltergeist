import { Command } from "commander";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerCliCommands } from "../src/cli/commands/index.js";
import { configureDeprecatedFlags } from "../src/cli/deprecated-flags.js";
import { PACKAGE_INFO } from "../src/cli/version.js";
import { stripAnsi } from "../src/utils/ansi.js";
import { createTempProject } from "./helpers/temp-project.js";

const { getStatus, daemon } = vi.hoisted(() => ({
  getStatus: vi.fn(),
  daemon: {
    startDaemonWithRetry: vi.fn(),
    isDaemonRunning: vi.fn(),
    stopDaemon: vi.fn(),
  },
}));
vi.mock("../src/factories.js", () => ({ createPoltergeist: () => ({ getStatus }) }));
vi.mock("../src/daemon/daemon-manager.js", () => ({
  DaemonManager: vi.fn(function () {
    return daemon;
  }),
}));

const target = {
  name: "cli",
  type: "executable",
  buildCommand: "echo build",
  outputPath: "./dist/cli",
  watchPaths: ["src/**/*.ts"],
};

describe("CLI commands", () => {
  let root: string;
  let configPath: string;
  let stateDir: string;
  let output: string[];
  let errors: string[];
  const cwd = process.cwd();

  function configure(targets: unknown[] = [target], file = configPath) {
    writeFileSync(file, JSON.stringify({ version: "1.0", projectType: "node", targets }));
  }

  beforeEach(() => {
    root = createTempProject("cli-commands-");
    configPath = join(root, "poltergeist.config.json");
    stateDir = join(root, "state");
    mkdirSync(stateDir);
    process.chdir(root);
    vi.stubEnv("POLTERGEIST_STATE_DIR", stateDir);
    vi.stubEnv("POLTERGEIST_TEST_MODE", undefined);
    output = [];
    errors = [];
    vi.spyOn(console, "log").mockImplementation((...args) => {
      output.push(stripAnsi(args.join(" ")));
    });
    vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(stripAnsi(args.join(" ")));
    });
    vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`Exit ${code}`);
    });
    daemon.startDaemonWithRetry.mockReset().mockResolvedValue(12345);
    daemon.isDaemonRunning.mockReset().mockResolvedValue(false);
    daemon.stopDaemon.mockReset().mockResolvedValue(undefined);
    getStatus.mockReset().mockResolvedValue({});
    configure();
  });

  afterEach(() => {
    process.chdir(cwd);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  async function run(...args: string[]) {
    const program = new Command();
    registerCliCommands(program);
    configureDeprecatedFlags(program);
    await program.parseAsync(args, { from: "user" });
    return output.join("\n");
  }

  it("reports version, help and failure exit codes from the CLI entry point", () => {
    const entry = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
    const invoke = (...args: string[]) =>
      spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), entry, ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 10_000,
        env: { ...process.env, NO_COLOR: "1" },
      });
    for (const flag of ["-v", "--version"]) {
      expect(invoke(flag)).toMatchObject({ status: 0, stdout: PACKAGE_INFO.version + "\n" });
    }
    const help = invoke("--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("poltergeist <command> [options]");
    expect(invoke()).toMatchObject({ status: 1, stderr: help.stdout });
    expect(invoke("haunt", "--help")).toMatchObject({
      status: 0,
      stdout: expect.stringContaining("Start watching and auto-building your project"),
    });
    expect(invoke("stop")).toMatchObject({
      status: 1,
      stderr: expect.stringContaining("No daemon running"),
    });
    expect(invoke("logs")).toMatchObject({
      status: 1,
      stderr: expect.stringContaining("No log file found for target: cli"),
    });
  });

  it("registers startup options on the haunt command", () => {
    const program = new Command();
    registerCliCommands(program);
    const help = program.commands.find((command) => command.name() === "haunt")?.helpInformation();
    for (const option of ["--target", "--config", "--verbose"]) expect(help).toContain(option);
  });

  it("starts the configured project and reports the daemon PID", async () => {
    const text = await run("haunt");
    expect(text).toContain("Starting daemon...");
    expect(text).toContain("Poltergeist daemon started (PID: 12345)");
    expect(daemon.startDaemonWithRetry).toHaveBeenCalledWith(
      expect.objectContaining({ targets: [expect.objectContaining({ name: "cli" })] }),
      expect.objectContaining({ projectRoot: root, configPath }),
    );
  });

  it("passes the selected target, explicit configuration and verbosity through the start alias", async () => {
    const file = join(root, "custom.json");
    configure([{ ...target, name: "tools" }], file);
    await run("start", "--config", file, "--target", "tools", "--verbose");
    expect(daemon.startDaemonWithRetry).toHaveBeenCalledWith(
      expect.objectContaining({ targets: [expect.objectContaining({ name: "tools" })] }),
      expect.objectContaining({ configPath: file, target: "tools", verbose: true }),
    );
  });

  it("lists configured targets when the requested one is unknown", async () => {
    await expect(run("haunt", "--target", "missing")).rejects.toThrow("Exit 1");
    expect(errors.join("\n")).toMatch(
      /Target 'missing' not found.*Available targets:.*cli \(executable\)/s,
    );
    expect(daemon.startDaemonWithRetry).not.toHaveBeenCalled();
  });

  it("warns about an empty selection but keeps watching for config changes", async () => {
    configure([{ ...target, enabled: false }]);
    expect(await run("haunt")).toContain("No enabled targets found");
    expect(daemon.startDaemonWithRetry).toHaveBeenCalledOnce();
  });

  it.each(["stop", "rest"])("stops the running project with %s", async (command) => {
    daemon.isDaemonRunning.mockResolvedValue(true);
    const text = await run(command);
    expect(text).toContain("Stopping daemon...");
    expect(text).toContain("Daemon stopped successfully");
    expect(daemon.stopDaemon).toHaveBeenCalledWith(root);
  });

  it("reports a stop error from the daemon manager", async () => {
    daemon.isDaemonRunning.mockResolvedValue(true);
    daemon.stopDaemon.mockRejectedValue(new Error("stop failed"));
    await expect(run("stop")).rejects.toThrow(/Failed to stop daemon: .*stop failed/);
  });

  it("does not try to stop a missing daemon", async () => {
    await expect(run("stop")).rejects.toThrow(/No daemon running/);
    expect(output.join("\n")).toContain("No Poltergeist daemon running");
    expect(daemon.stopDaemon).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "formats mixed results and gates verbose statistics (verbose=%s)",
    async (verbose) => {
      const timestamp = new Date().toISOString();
      getStatus.mockResolvedValue({
        cli: {
          status: "building",
          process: {
            pid: 1234,
            isActive: true,
            hostname: "test-host",
            lastHeartbeat: timestamp,
            startTime: timestamp,
          },
          lastBuild: {
            timestamp,
            status: "success",
            duration: 1234,
            gitHash: "abc123",
            builder: "ExecutableBuilder",
          },
          appInfo: { bundleId: "com.test.app" },
          pendingFiles: 3,
          buildCommand: "echo build",
          buildStats: {
            averageDuration: 1234,
            minDuration: 1234,
            maxDuration: 1234,
            successfulBuilds: [{ duration: 1234, timestamp }],
          },
        },
        lib: {
          status: "failure",
          lastBuild: { timestamp, status: "failure", errorSummary: "Compilation failed" },
        },
      });
      const text = await run("status", ...(verbose ? ["--verbose"] : []));
      for (const line of [
        "Poltergeist Status",
        "Target: cli",
        "Process: Running (PID: 1234",
        "✅ Success",
        "❌ Failed",
        "🔨 Building",
        "Build Time: 1234ms",
        "Git Hash: abc123",
        "Bundle ID: com.test.app",
        "Pending Files: 3",
        "Compilation failed",
      ]) {
        expect(text).toContain(line);
      }
      for (const detail of [
        "Uptime:",
        "Build Command:",
        "Build Statistics:",
        "Average Duration:",
        "Min Duration:",
        "Max Duration:",
        "Recent Successful Builds:",
      ]) {
        expect(text.includes(detail), detail).toBe(verbose);
      }
    },
  );

  it("keeps build progress out of JSON output", () => {
    configure([
      {
        ...target,
        buildCommand: `node -e "console.log(42);require('fs').writeFileSync('app.js', '')"`,
        outputPath: "app.js",
      },
    ]);
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../dist/cli.js", import.meta.url)), "build", "cli", "--json"],
      {
        cwd: root,
        encoding: "utf8",
        timeout: 10000,
        env: { ...process.env, POLTERGEIST_NOTIFICATIONS: "false" },
      },
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("42");
    expect(JSON.parse(result.stdout)).toMatchObject({ target: "cli", status: "success" });
  });

  it("returns JSON for the entire project without a target filter", async () => {
    const status = { cli: { status: "idle" }, app: { status: "building" } };
    getStatus.mockResolvedValue(status);
    expect(JSON.parse(await run("status", "--json"))).toEqual(status);
    expect(getStatus).toHaveBeenCalledWith(undefined);
  });

  it("returns the requested status as JSON", async () => {
    const status = { cli: { status: "idle" } };
    getStatus.mockResolvedValue(status);
    expect(JSON.parse(await run("status", "--target", "cli", "--json"))).toEqual(status);
    expect(getStatus).toHaveBeenCalledWith("cli");
  });

  it("reports a missing target", async () => {
    expect(await run("status", "--target", "missing")).toContain("Target 'missing' not found");
  });

  it("lists executable and application properties", async () => {
    configure([
      target,
      {
        type: "app-bundle",
        name: "app",
        buildCommand: "xcodebuild",
        enabled: false,
        bundleId: "com.test.app",
        platform: "macos",
        watchPaths: ["*.swift"],
      },
    ]);
    const text = await run("list");
    for (const line of [
      "Configured Targets",
      "✓ cli (executable)",
      "app (app-bundle)",
      "Output: ./dist/cli",
      "Bundle ID: com.test.app",
      "Platform: macos",
    ])
      expect(text).toContain(line);
  });

  it("lists an empty project", async () => {
    configure([]);
    expect(await run("list")).toContain("No targets configured");
  });

  function state(
    name: string,
    days: number,
    daemon: "live" | "stopped" | "crashed" = days === 0 ? "live" : "stopped",
  ) {
    const file = join(stateDir, `${name}-12345678-cli.state`);
    const timestamp = new Date(Date.now() - days * 86400000).toISOString();
    writeFileSync(
      file,
      JSON.stringify({
        version: "1.0",
        projectPath: root,
        projectName: basename(root),
        target: "cli",
        targetType: "executable",
        configPath,
        process: {
          pid: daemon === "live" ? process.pid : 2_147_483_647,
          hostname: "test-host",
          isActive: daemon !== "stopped",
          startTime: timestamp,
          lastHeartbeat: timestamp,
        },
      }),
    );
    return file;
  }

  it("removes stale state but preserves active files", async () => {
    const stale = state("old", 10);
    const fresh = state("fresh", 0);
    const exited = state("exited", 1);
    const crashed = state("crashed", 0, "crashed");
    const oldCrash = state("old-crash", 10, "crashed");
    const live = state("live", 45, "live");
    expect(await run("clean")).toContain("Removed");
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(exited)).toBe(true);
    expect(existsSync(crashed)).toBe(true);
    expect(existsSync(oldCrash)).toBe(false);
    expect(existsSync(live)).toBe(true);
  });

  it.each([
    [[], "Would remove", 10],
    [["--all"], "Reason: all files", 0],
    [["--days", "30"], "30+ days", 45],
  ] as const)("previews cleanup with %j without deleting state", async (flags, message, age) => {
    const file = state("project", age);
    expect(await run("clean", "--dry-run", ...flags)).toContain(message);
    expect(existsSync(file)).toBe(true);
  });

  it("displays raw output from the target log", async () => {
    writeFileSync(join(root, "cli.log"), "test logs");
    expect(await run("logs")).toContain("test logs");
  });

  it("reports a missing log file", async () => {
    await expect(run("logs")).rejects.toThrow("No log file found");
  });

  it.each(["missing", "invalid"])("rejects %s configuration before startup", async (kind) => {
    if (kind === "missing") rmSync(configPath);
    else writeFileSync(configPath, "{");
    await expect(run("haunt")).rejects.toThrow(/Failed to load configuration/);
    expect(daemon.startDaemonWithRetry).not.toHaveBeenCalled();
  });

  it.each(["--cli", "--mac"])("explains deprecated %s", async (flag) => {
    await expect(run("haunt", flag)).rejects.toThrow(`Deprecated flag ${flag}`);
    expect(errors.join("\n")).toContain("--target <name>");
  });
});
