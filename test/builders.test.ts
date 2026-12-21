import { ChildProcess, spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppBundleBuilder, BuilderFactory, ExecutableBuilder } from "../src/builders/index.js";
import { StateManager } from "../src/state.js";
import type { AppBundleTarget, ExecutableTarget } from "../src/types.js";
import { createMockLogger } from "./helpers.js";
import { createTempProject } from "./helpers/temp-project.js";

vi.mock("child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: vi.fn(),
  execSync: vi.fn(() => "abc123"),
}));

const cli: ExecutableTarget = {
  name: "cli",
  type: "executable",
  enabled: true,
  buildCommand: "npm run build",
  outputPath: "cli.js",
  watchPaths: ["src/**/*.ts"],
};
const app: AppBundleTarget = {
  name: "mac-app",
  type: "app-bundle",
  platform: "macos",
  enabled: true,
  buildCommand: "xcodebuild -scheme MyApp",
  bundleId: "com.example.app",
  watchPaths: ["src/**/*.swift"],
  autoRelaunch: false,
};

function finishBuild(result: number | Error, diagnostic?: string) {
  vi.mocked(spawn).mockImplementationOnce(() => {
    const child = Object.assign(new ChildProcess(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    queueMicrotask(() => {
      if (diagnostic) child.stderr.write(diagnostic);
      if (result instanceof Error) child.emit("error", result);
      else child.emit("close", result);
    });
    return child;
  });
}

describe("builders", () => {
  let root: string;
  let state: StateManager;
  let logger: ReturnType<typeof createMockLogger>;
  beforeEach(() => {
    root = createTempProject("builder-");
    vi.stubEnv("POLTERGEIST_STATE_DIR", join(root, "state"));
    logger = createMockLogger();
    state = new StateManager(root, logger);
    writeFileSync(join(root, cli.outputPath), "artifact");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(spawn).mockReset();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("dispatches by target type and rejects unknown configuration values", () => {
    expect(BuilderFactory.createBuilder(cli, root, logger, state)).toBeInstanceOf(
      ExecutableBuilder,
    );
    expect(BuilderFactory.createBuilder(app, root, logger, state)).toBeInstanceOf(AppBundleBuilder);
    expect(() =>
      BuilderFactory.createBuilder(
        // @ts-expect-error Unvalidated JSON can contain an unknown type.
        { ...cli, type: "unsupported-type" },
        root,
        logger,
        state,
      ),
    ).toThrow("Unknown target type: unsupported-type");
  });

  it("rejects an empty executable build command", async () => {
    const builder = new ExecutableBuilder({ ...cli, buildCommand: "" }, root, logger, state);
    await expect(builder.validate()).rejects.toThrow("buildCommand is required");
  });

  it("merges the target environment and records the built executable", async () => {
    vi.stubEnv("BUILDER_INHERITED", "inherited");
    vi.stubEnv("BUILD_VERSION", "original");
    const environment = {
      BUILD_VERSION: "1.2.3",
      NODE_ENV: "production",
      "SPECIAL-VAR": "with-dash",
      VAR_WITH_UNDERSCORE: "underscore_value",
      PATH_ADDITION: "/custom/path:$PATH",
      QUOTED_VAR: '"quoted value"',
      EMPTY_VAR: "",
    };
    const builder = new ExecutableBuilder({ ...cli, environment }, root, logger, state);
    finishBuild(0);
    const result = await builder.build(["src/main.ts"]);
    expect(result).toMatchObject({ status: "success", targetName: "cli" });
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining("[cli] Building with 1 changed file(s)"),
    );
    expect(spawn).toHaveBeenCalledWith(
      cli.buildCommand,
      expect.objectContaining({
        cwd: root,
        shell: true,
        stdio: ["inherit", "pipe", "pipe"],
        env: expect.objectContaining({ ...environment, BUILDER_INHERITED: "inherited" }),
      }),
    );
    expect(await state.readState("cli")).toMatchObject({
      lastBuild: { status: "success", targetName: "cli" },
      appInfo: { outputPath: join(root, cli.outputPath) },
    });
  });

  it.each([
    [1, "Build process exited with code 1"],
    [139, "Build process exited with code 139"],
    [new Error("spawn ENOENT"), "spawn ENOENT"],
  ] as const)("persists the failure for %s", async (result, message) => {
    finishBuild(result);
    const builder = new ExecutableBuilder(cli, root, logger, state);
    const status = await builder.build([]);
    expect(status.status).toBe("failure");
    expect(status.error).toContain(message);
    expect((await state.readState("cli"))?.lastBuild).toMatchObject({
      targetName: "cli",
      status: "failure",
      error: expect.stringContaining(message),
    });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("[cli] Build failed"));
  });

  it("reports an existing lock without starting a process or replacing state", async () => {
    vi.spyOn(state, "isLocked").mockResolvedValue(true);
    const initialize = vi.spyOn(state, "initializeState");
    const onLock = vi.fn();
    const builder = new ExecutableBuilder(cli, root, logger, state);
    const result = await builder.build([], { onLock });
    expect(result.status).toBe("building");
    expect(onLock).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("[cli] Build already in progress"),
    );
    expect(initialize).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("clears the lock before a forced build", async () => {
    const unlock = vi.spyOn(state, "forceUnlock").mockResolvedValue(true);
    const locked = vi.spyOn(state, "isLocked");
    const builder = new ExecutableBuilder(cli, root, logger, state);
    finishBuild(0);
    expect((await builder.build([], { force: true })).status).toBe("success");
    expect(unlock).toHaveBeenCalledWith("cli");
    expect(unlock).toHaveBeenCalledBefore(vi.mocked(spawn));
    expect(locked).not.toHaveBeenCalled();
  });

  it("records the bundle ID without launching the app when autoRelaunch is off", async () => {
    const builder = new AppBundleBuilder(app, root, logger, state);
    finishBuild(0);
    expect((await builder.build([])).status).toBe("success");
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining("[mac-app] Building with 0 changed file(s)"),
    );
    expect((await state.readState(app.name))?.appInfo?.bundleId).toBe(app.bundleId);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("includes Xcode diagnostics in the saved failure summary", async () => {
    const builder = new AppBundleBuilder(app, root, logger, state);
    const diagnostic = "ContentView.swift:42:5: error: cannot find 'unknownFunction' in scope";
    finishBuild(1, diagnostic);
    expect((await builder.build([])).status).toBe("failure");
    expect((await state.readState(app.name))?.lastBuild?.errorSummary).toBe(diagnostic);
  });
});
