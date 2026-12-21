import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigLoader, ConfigurationError } from "../src/config.js";

describe("Config Migration", () => {
  it("should reject old configuration format", () => {
    const oldConfigPath = resolve(import.meta.dirname, "fixtures/old-config.json");
    const loader = new ConfigLoader(oldConfigPath);

    expect(() => loader.loadConfig()).toThrow(ConfigurationError);
    expect(() => loader.loadConfig()).toThrow("Old configuration format detected");
  });

  it("should accept new configuration format", () => {
    const newConfigPath = resolve(import.meta.dirname, "fixtures/test-config.json");
    const loader = new ConfigLoader(newConfigPath);

    const config = loader.loadConfig();
    expect(config.targets).toHaveLength(2);
    expect(config.targets[0].name).toBe("test-cli");
    expect(config.targets[0].type).toBe("executable");
    expect(config.targets[1].name).toBe("test-app");
    expect(config.targets[1].type).toBe("app-bundle");
  });
});
