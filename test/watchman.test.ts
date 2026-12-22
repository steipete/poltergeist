import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WatchmanClient } from "../src/watchman.js";
import { createMockLogger } from "./helpers.js";

function createTransport() {
  return Object.assign(new EventEmitter(), {
    command: vi.fn((args: unknown[], done: (error: Error | null, response: unknown) => void) => {
      if (args[0] === "watch-project") return done(null, { watch: args[1] });
      if (args[0] === "clock") return done(null, { clock: "c:1:2" });
      done(null, {});
    }),
    end: vi.fn(),
    capabilityCheck: vi.fn((_caps: unknown, done: (error: Error | null) => void) => done(null)),
  });
}

let mockWatchmanInstance: ReturnType<typeof createTransport>;
const factory = vi.hoisted(() => vi.fn());
vi.mock("../src/utils/watchman-wrapper.js", () => ({ createWatchmanClient: factory }));

describe("WatchmanClient", () => {
  let client: WatchmanClient;
  const mockLogger = createMockLogger();

  beforeEach(() => {
    vi.clearAllMocks();
    mockWatchmanInstance = createTransport();
    factory.mockImplementation(createTransport).mockReturnValueOnce(mockWatchmanInstance);
    client = new WatchmanClient(mockLogger);
  });

  describe("Connection", () => {
    it("should connect to watchman successfully", async () => {
      await client.connect();

      expect(mockWatchmanInstance.capabilityCheck).toHaveBeenCalledWith(
        { optional: [], required: ["relative_root"] },
        expect.any(Function),
      );
      expect(mockLogger.info).toHaveBeenCalledWith("Connected to Watchman");
    });

    it("should handle connection errors", async () => {
      mockWatchmanInstance.capabilityCheck.mockImplementation((_caps, callback) => {
        callback(new Error("Connection failed"));
      });

      await expect(client.connect()).rejects.toThrow(
        "Watchman capability check failed: Connection failed",
      );
    });
  });

  describe("Watch Operations", () => {
    beforeEach(async () => {
      await client.connect();
      vi.clearAllMocks();
    });

    it("should watch a project successfully", async () => {
      const projectPath = "/test/project";

      await client.watchProject(projectPath);

      expect(mockWatchmanInstance.command).toHaveBeenCalledWith(
        ["watch-project", projectPath],
        expect.any(Function),
      );
      expect(mockLogger.info).toHaveBeenCalledWith(`Watching project at: ${projectPath}`);
    });

    it("should handle watch errors", async () => {
      const projectPath = "/non/existent/path";

      mockWatchmanInstance.command.mockImplementation((args, callback) => {
        if (args[0] === "watch-project") {
          callback(new Error("unable to resolve root"), null);
        }
      });

      await expect(client.watchProject(projectPath)).rejects.toThrow(
        "Failed to watch project: unable to resolve root",
      );
    });
  });

  describe("Subscriptions", () => {
    beforeEach(async () => {
      await client.connect();
      await client.watchProject("/test/project");
      vi.clearAllMocks();
    });

    it("should create subscriptions with enhanced expressions", async () => {
      const callback = vi.fn();

      await client.subscribe(
        "/test/project",
        "test-subscription",
        {
          expression: ["match", "**/*.js", "wholename"],
          fields: ["name", "exists", "type"],
        },
        callback,
        [
          ["not", ["match", "**/.build/**", "wholename"]],
          ["not", ["match", "**/DerivedData/**", "wholename"]],
          ["not", ["match", "**/node_modules/**", "wholename"]],
          ["not", ["match", "**/.git/**", "wholename"]],
        ],
      );

      expect(mockWatchmanInstance.command).toHaveBeenCalledWith(
        expect.arrayContaining([
          "subscribe",
          "/test/project",
          "test-subscription",
          expect.objectContaining({
            expression: expect.arrayContaining([
              "allof",
              ["match", "**/*.js", "wholename"],
              ["not", ["match", "**/.build/**", "wholename"]],
              ["not", ["match", "**/DerivedData/**", "wholename"]],
              ["not", ["match", "**/node_modules/**", "wholename"]],
              ["not", ["match", "**/.git/**", "wholename"]],
            ]),
            fields: ["name", "exists", "type"],
          }),
        ]),
        expect.any(Function),
      );
    });

    it("should handle subscription errors", async () => {
      mockWatchmanInstance.command.mockImplementation((args, callback) => {
        if (args[0] === "subscribe") {
          callback(new Error("Subscription failed"), null);
        }
      });

      await expect(
        client.subscribe(
          "/test/project",
          "test-subscription",
          {
            expression: ["match", "**/*.js", "wholename"],
            fields: ["name", "exists"],
          },
          vi.fn(),
        ),
      ).rejects.toThrow("Failed to create subscription: Subscription failed");
    });

    it("should handle file change events", async () => {
      const callback = vi.fn();
      await client.subscribe(
        "/test/project",
        "test-subscription",
        {
          expression: ["match", "**/*.js", "wholename"],
          fields: ["name", "exists", "type"],
        },
        callback,
      );

      mockWatchmanInstance.emit("subscription", {
        subscription: "test-subscription",
        files: [
          { name: "src/index.js", exists: true, new: true },
          { name: "src/utils.js", exists: true, new: false },
        ],
      });

      expect(callback).toHaveBeenCalledWith([
        { name: "src/index.js", exists: true, type: "new" },
        { name: "src/utils.js", exists: true, type: undefined },
      ]);
    });
  });

  describe("Unsubscribe", () => {
    beforeEach(async () => {
      await client.connect();
      await client.watchProject("/test/project");
    });

    it("should unsubscribe from watches", async () => {
      await client.subscribe(
        "/test/project",
        "test-subscription",
        {
          expression: ["match", "**/*.js", "wholename"],
          fields: ["name", "exists"],
        },
        vi.fn(),
      );

      vi.clearAllMocks();

      // Then unsubscribe
      await client.unsubscribe("test-subscription");

      expect(mockWatchmanInstance.command).toHaveBeenCalledWith(
        ["unsubscribe", "/test/project", "test-subscription"],
        expect.any(Function),
      );
    });

    it("should handle unsubscribe errors gracefully", async () => {
      await client.subscribe(
        "/test/project",
        "test-subscription",
        {
          expression: ["match", "**/*.js", "wholename"],
          fields: ["name", "exists"],
        },
        vi.fn(),
      );

      mockWatchmanInstance.command.mockImplementation((args, callback) => {
        if (args[0] === "unsubscribe") {
          callback(new Error("Unsubscribe failed"), null);
        }
      });

      await expect(client.unsubscribe("test-subscription")).resolves.toBeUndefined();

      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("Failed to unsubscribe test-subscription"),
      );
    });
  });

  describe("Disconnect", () => {
    beforeEach(async () => {
      await client.connect();
      await client.watchProject("/test/project");
    });

    it("should disconnect cleanly", async () => {
      await client.subscribe(
        "/test/project",
        "test-subscription",
        {
          expression: ["match", "**/*.js", "wholename"],
          fields: ["name", "exists"],
        },
        vi.fn(),
      );

      await client.disconnect();
      mockWatchmanInstance.emit("end");
      expect(client.isConnected()).toBe(false);
      expect(mockLogger.error).not.toHaveBeenCalledWith("Watchman connection ended unexpectedly");

      // Should unsubscribe
      expect(mockWatchmanInstance.command).toHaveBeenCalledWith(
        ["unsubscribe", "/test/project", "test-subscription"],
        expect.any(Function),
      );

      // Should remove watch
      expect(mockWatchmanInstance.command).toHaveBeenCalledWith(
        ["watch-del", "/test/project"],
        expect.any(Function),
      );

      // Should end client
      expect(mockWatchmanInstance.end).toHaveBeenCalled();
    });
  });

  describe("Connection Status", () => {
    it("should report disconnected initially", () => {
      expect(client.isConnected()).toBe(false);
    });

    it("should report connected after watching a project", async () => {
      await client.connect();
      await client.watchProject("/test/project");

      expect(client.isConnected()).toBe(true);
    });
  });

  describe("Error Handling", () => {
    it("should emit error events", () => {
      const errorHandler = vi.fn();
      client.on("error", errorHandler);

      const testError = new Error("Test error");
      mockWatchmanInstance.emit("error", testError);

      expect(mockLogger.error).toHaveBeenCalledWith("Watchman client error:", testError);
      expect(errorHandler).toHaveBeenCalledWith(testError);
    });

    it("should emit disconnected events", () => {
      const disconnectHandler = vi.fn();
      client.on("disconnected", disconnectHandler);

      mockWatchmanInstance.emit("end");

      expect(mockLogger.error).toHaveBeenCalledWith("Watchman connection ended unexpectedly");
      expect(disconnectHandler).toHaveBeenCalled();
    });
  });
});
