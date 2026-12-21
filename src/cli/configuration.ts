import { ConfigurationError } from "../config.js";
import type { PoltergeistConfig } from "../types.js";
import { ConfigurationManager } from "../utils/config-manager.js";

export interface LoadedConfiguration {
  config: PoltergeistConfig;
  projectRoot: string;
  configPath: string;
}

export class ConfigurationLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationLoadError";
  }
}

export async function loadConfiguration(configPath?: string): Promise<LoadedConfiguration> {
  try {
    const {
      config,
      projectRoot,
      configPath: path,
    } = await ConfigurationManager.getConfig(configPath);
    return { config, projectRoot, configPath: path };
  } catch (error) {
    if (error instanceof ConfigurationError) {
      throw new ConfigurationLoadError(error.message);
    } else {
      throw new ConfigurationLoadError(`Failed to load configuration: ${error}`);
    }
  }
}

export type GitSummaryMode = "ai" | "list" | undefined;

export function parseGitSummaryModeOption(value?: string): GitSummaryMode {
  if (!value) {
    return undefined;
  }
  const normalized = value.toLowerCase();
  if (normalized === "ai" || normalized === "list") {
    return normalized;
  }
  throw new Error(`Invalid git mode "${value}". Use "ai" or "list".`);
}
