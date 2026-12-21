import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { expect, it, vi } from "vitest";
import * as watchman from "../src/utils/watchman-wrapper.js";
import { SimpleLogger } from "../src/logger.js";
import { Poltergeist } from "../src/poltergeist.js";
import { ConfigurationManager } from "../src/utils/config-manager.js";
import { createDefaultDependencies } from "../src/factories.js";

const available = spawnSync("watchman", ["--version"], { timeout: 5000 }).status === 0;

it.skipIf(!available).each(["poltergeist.config.json", "custom[dev].json", "configs/custom.json"])(
  "applies a real configuration edit delivered by Watchman for %s",
  async (filename) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "poltergeist-config-reload-")));
    const prior = process.env.POLTERGEIST_STATE_DIR;
    process.env.POLTERGEIST_STATE_DIR = join(dir, "states");
    const configPath = join(dir, filename);
    mkdirSync(dirname(configPath), { recursive: true });
    const config = { version: "1.0", projectType: "node", watchman: { settlingDelay: 50 } };
    writeFileSync(configPath, JSON.stringify({ ...config, targets: [] }));
    const logger = new SimpleLogger(undefined, "error");
    const transport = watchman.createWatchmanClient();
    const factory = vi.spyOn(watchman, "createWatchmanClient").mockReturnValueOnce(transport);
    const deps = createDefaultDependencies(dir, logger);
    factory.mockRestore();
    const sync = (command: string) =>
      new Promise<void>((resolve, reject) => {
        void transport.command([command, dir, { sync_timeout: 3000 }], (error) =>
          error ? reject(error) : resolve(),
        );
      });
    const app = new Poltergeist(
      await ConfigurationManager.loadConfigFromPath(configPath),
      dir,
      logger,
      deps,
      configPath,
    );
    try {
      await app.start(undefined, { waitForInitialBuilds: false });
      await sync("clock");
      writeFileSync(
        configPath,
        JSON.stringify({
          ...config,
          targets: [
            {
              name: "added-by-reload",
              type: "executable",
              enabled: false,
              buildCommand: "echo unused",
              outputPath: "unused",
              watchPaths: [],
            },
          ],
        }),
      );
      // A clock or query on another socket can observe the edit before this
      // subscription has delivered it. Flush on the subscribing connection.
      await sync("flush-subscriptions");
      await vi.waitFor(
        async () => {
          expect(await app.getStatus()).toHaveProperty("added-by-reload");
        },
        { timeout: 5000 },
      );
    } finally {
      await app.stop();
      if (prior === undefined) delete process.env.POLTERGEIST_STATE_DIR;
      else process.env.POLTERGEIST_STATE_DIR = prior;
      rmSync(dir, { recursive: true, force: true });
    }
  },
  10000,
);
