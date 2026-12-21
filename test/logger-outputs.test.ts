import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it.each(["debug", "info", "warn", "error"])(
  "preserves a project file named %s when reading status",
  (level) => {
    const dir = mkdtempSync(join(tmpdir(), "poltergeist-console-"));
    try {
      writeFileSync(join(dir, level), "project data");
      writeFileSync(
        join(dir, "poltergeist.config.json"),
        JSON.stringify({
          version: "1.0",
          projectType: "node",
          targets: [],
          logging: { level },
        }),
      );
      const result = spawnSync(process.execPath, [resolve("dist/cli.js"), "status", "--json"], {
        cwd: dir,
        env: { ...process.env, POLTERGEIST_STATE_DIR: join(dir, "state") },
        encoding: "utf8",
        timeout: 10000,
      });
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toHaveProperty("_paused", false);
      expect(readFileSync(join(dir, level), "utf8")).toBe("project data");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

const hasBun = spawnSync("bun", ["--version"], { timeout: 5000 }).status === 0;

it.skipIf(!hasBun)("filters console output at the configured severity under Bun", () => {
  const result = spawnSync(
    "bun",
    [
      "--input-type=module",
      "-e",
      `
    import { createLogger } from "./dist/logger.js";
    const logger = createLogger(undefined, "warn");
    logger.warn("first-message");
    const verbose = createLogger(undefined, "debug");
    verbose.debug("visible-debug");
    logger.debug("hidden-debug");
    logger.info("hidden-info");
    logger.warn("visible-warning");
    logger.error("visible-error");
  `,
    ],
    {
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        NODE_ENV: "production",
        VITEST: "",
        VITEST_POOL_ID: "",
        VITEST_WORKER_ID: "",
      },
    },
  );
  expect(result.status, result.stderr).toBe(0);
  const output = result.stdout + result.stderr;
  expect(output).toMatch(/WARNING \[poltergeist\] 👻 first-message/);
  expect(output).toMatch(/DEBUG \[poltergeist\] 👻 visible-debug/);
  expect(output).toContain("visible-warning");
  expect(output).toContain("visible-error");
  expect(output).not.toContain("hidden-");
});
