/**
 * Load a project configuration and read its current build state.
 *
 * @example
 * ```ts
 * import { ConfigurationManager, createPoltergeist } from "@steipete/poltergeist";
 *
 * const project = await ConfigurationManager.discoverAndLoadConfig();
 * if (!project) throw new Error("No poltergeist.config.json found");
 * const { config, projectRoot, configPath } = project;
 * const watcher = createPoltergeist(config, projectRoot, undefined, configPath);
 * console.log(await watcher.getStatus());
 * ```
 * @packageDocumentation
 */
export * from "./build-queue.js";
export * from "./builders/index.js";
export * from "./config.js";
export * from "./factories.js";
export * from "./interfaces.js";
export * from "./logger.js";
export * from "./notifier.js";
export * from "./poltergeist.js";
export * from "./priority-engine.js";
export * from "./state.js";
export * from "./types.js";
export * from "./utils/build-status-manager.js";
export * from "./utils/config-manager.js";
export * from "./utils/filesystem.js";
export * from "./utils/process-manager.js";
export { WatchmanClient, WatchSubscription } from "./watchman.js";
export { WatchmanConfigManager } from "./watchman-config.js";
