import { Command } from "commander";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerStatusCommands } from "../src/cli/commands/status.js";
import { stripAnsi } from "../src/utils/ansi.js";
import { createTempProject } from "./helpers/temp-project.js";

const { getStatus, loadConfig } = vi.hoisted(() => ({
  getStatus: vi.fn<() => Promise<Record<string, unknown>>>(),
  loadConfig: vi.fn(),
}));
vi.mock("../src/factories.js", () => ({ createPoltergeist: () => ({ getStatus }) }));
vi.mock("../src/logger.js");
vi.mock("../src/cli/shared.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/cli/shared.js")>()),
  loadConfigOrExit: loadConfig,
  exitWithError: (message: string, code = 1) => {
    throw new Error(`Exit ${code}: ${stripAnsi(message)}`);
  },
}));

const now = Date.parse("2026-01-02T03:04:05.000Z");
const building = {
  status: "watching",
  buildCommand: "npm run build:test",
  lastBuild: { status: "building", timestamp: new Date(now - 45000).toISOString() },
  buildStats: { averageDuration: 180000 },
};
const originalTTY = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");

describe("status, wait and logs", () => {
  let projectRoot: string;
  let output: string[];
  function setTTY(value: boolean) {
    Object.defineProperty(process.stdout, "isTTY", { value, configurable: true });
  }
  function configure(...names: string[]) {
    const targets = names.map((name) => ({
      name,
      type: "executable",
      enabled: true,
      outputPath: join(projectRoot, name),
    }));
    loadConfig.mockResolvedValue({
      config: { version: "1.0", projectType: "node", targets },
      projectRoot,
      configPath: join(projectRoot, "poltergeist.config.json"),
    });
  }
  function run(...args: string[]) {
    const program = new Command();
    registerStatusCommands(program);
    return program.parseAsync(args, { from: "user" });
  }
  beforeEach(() => {
    projectRoot = createTempProject("agent-commands-");
    vi.stubEnv("POLTERGEIST_STATE_DIR", join(projectRoot, "state"));
    setTTY(false);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(now);
    output = [];
    vi.spyOn(console, "log").mockImplementation((text = "") => {
      output.push(stripAnsi(String(text)));
    });
    configure("app");
    getStatus.mockReset().mockResolvedValue({ app: building });
  });
  afterEach(() => {
    if (originalTTY) Object.defineProperty(process.stdout, "isTTY", originalTTY);
    else Reflect.deleteProperty(process.stdout, "isTTY");
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it.each([true, false])(
    "shows elapsed time and limits agent instructions to pipes (tty=%s)",
    async (tty) => {
      setTTY(tty);
      await run("status");
      const text = output.join("\n");
      expect(text).toContain("Elapsed: 45s / ~180s (135s remaining)");
      for (const instruction of [
        "Use 'poltergeist wait app' (timeout: 210s recommended)",
        "Or 'poltergeist logs app -f' for detailed output.",
        "DO NOT run build commands manually unless build fails.",
      ])
        expect(text.includes(instruction)).toBe(!tty);
    },
  );

  it("selects one active build and polls only that target once per second", async () => {
    getStatus
      .mockResolvedValueOnce({ app: building, _buildQueue: building })
      .mockResolvedValueOnce({ app: building })
      .mockResolvedValueOnce({ app: { lastBuild: { status: "success", duration: 1900 } } });
    const pending = run("wait");
    await vi.advanceTimersByTimeAsync(999);
    expect(getStatus.mock.calls).toEqual([[], ["app"]]);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(getStatus.mock.calls).toEqual([[], ["app"], ["app"]]);
    expect(output.join("\n")).toContain(
      "⏳ Waiting for 'app' build...\nCommand: npm run build:test\nStarted: 45s ago, ~135s remaining",
    );
    expect(output).toContain("✅ Build completed successfully");
    expect(output).toContain("Duration: 2s");
  });

  it("stops polling after the requested deadline", async () => {
    const rejection = expect(run("wait", "app", "--timeout", "2")).rejects.toThrow(
      "Exit 1: ❌ Build failed\nError: Timeout exceeded",
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(output).not.toContain("Timeout exceeded");
    await vi.advanceTimersByTimeAsync(1000);
    await rejection;
    expect(output).toContain("Timeout exceeded");
    expect(getStatus).toHaveBeenCalledTimes(5);
  });

  it.each([
    [
      { app: { lastBuild: { status: "failure", errorSummary: "TypeScript compilation failed" } } },
      "Error: TypeScript compilation failed",
    ],
    [{}, "Target disappeared"],
    [{ app: { lastBuild: { status: "idle" } } }, "Build ended with status: idle"],
  ] as const)("stops on %j", async (last, message) => {
    getStatus.mockResolvedValueOnce({ app: building }).mockResolvedValueOnce(last);
    await expect(run("wait", "app")).rejects.toThrow("Exit 1: ❌ Build failed");
    expect(output).toContain("❌ Build failed");
    expect(output).toContain(message);
    expect(getStatus).toHaveBeenCalledTimes(2);
  });

  it("does not silently select among multiple builds", async () => {
    configure("app", "lib");
    getStatus.mockResolvedValue({ app: building, lib: { ...building, buildCommand: "make lib" } });
    await expect(run("wait")).rejects.toThrow(
      /Multiple targets building.*app: npm run build:test.*lib: make lib.*Usage: poltergeist wait <target>/s,
    );
    await expect(run("logs")).rejects.toThrow(/Multiple targets building.*app.*lib/s);
  });

  it("prints only the requested tail of the single enabled target", async () => {
    getStatus.mockResolvedValue({ app: { status: "idle" } });
    writeFileSync(join(projectRoot, "app.log"), "old message\nBuild started\n");
    await run("logs", "-t", "1");
    expect(output.join("\n")).toContain("Build started");
    expect(output.join("\n")).not.toContain("old message");
  });

  it("chooses the active target log even with another enabled target", async () => {
    configure("lib", "app");
    getStatus.mockResolvedValue({ lib: { status: "idle" }, app: building });
    writeFileSync(join(projectRoot, "app.log"), "Build started\n");
    await run("logs");
    expect(output.join("\n")).toContain("Build started");
  });
});
