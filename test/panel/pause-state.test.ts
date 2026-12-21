import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { StatusPanelController } from "../../src/panel/panel-controller.js";
import { FileSystemUtils } from "../../src/utils/filesystem.js";
import { createMockLogger, createTestConfig } from "../helpers.js";

it.each([false, true])("tracks pause changes when the status reader cached %s", async (paused) => {
  const root = mkdtempSync(join(tmpdir(), "panel-pause-"));
  vi.stubEnv("POLTERGEIST_STATE_DIR", root);
  const controller = new StatusPanelController({
    projectRoot: root,
    config: createTestConfig(),
    logger: createMockLogger(),
    fetchStatus: async () => ({ _paused: paused }),
  });
  try {
    await controller.pause();
    expect(FileSystemUtils.readPauseFlag(root)).toBe(true);
    expect(controller.getSnapshot().paused).toBe(true);

    await controller.resume();
    expect(FileSystemUtils.readPauseFlag(root)).toBe(false);
    expect(controller.getSnapshot().paused).toBe(false);
  } finally {
    controller.dispose();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
