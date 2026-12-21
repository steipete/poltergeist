import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { createMockLogger } from "./helpers.js";
import { createWatchmanClient } from "../src/utils/watchman-wrapper.js";
import { WatchmanClient } from "../src/watchman.js";

vi.mock("../src/utils/watchman-wrapper.js", () => ({ createWatchmanClient: vi.fn() }));

it("replaces subscription handlers and removes them on unsubscribe", async () => {
  const transport = Object.assign(new EventEmitter(), {
    end: vi.fn(),
    command: vi.fn((args: string[], callback: (error: null, result: object) => void) => {
      callback(null, args[0] === "watch-project" ? { watch: "/project" } : { clock: "c:1:1" });
    }),
  });
  const clock = Object.assign(new EventEmitter(), { command: transport.command, end: vi.fn() });
  vi.mocked(createWatchmanClient).mockReturnValueOnce(transport).mockReturnValueOnce(clock);
  const client = new WatchmanClient(createMockLogger());
  await client.watchProject("/project");
  const oldCallback = vi.fn();
  const currentCallback = vi.fn();
  const expression = { expression: ["match", "src/*.ts", "wholename"], fields: ["name"] };
  await client.subscribe("/project", "source", expression, oldCallback);
  await client.subscribe("/project", "source", expression, currentCallback);
  transport.emit("subscription", {
    subscription: "source",
    files: [{ name: "src/app.ts", exists: true }],
  });
  expect(oldCallback).not.toHaveBeenCalled();
  expect(currentCallback).toHaveBeenCalledTimes(1);
  await client.unsubscribe("source");
  transport.emit("subscription", {
    subscription: "source",
    files: [{ name: "src/app.ts", exists: true }],
  });
  expect(currentCallback).toHaveBeenCalledTimes(1);
});

it.each([
  { delay: 25, expected: "c:1:2" },
  { delay: 10_000, expected: undefined },
])(
  "uses a clock after $delay ms only if it arrived before the deadline",
  async ({ delay, expected }) => {
    vi.useFakeTimers();
    try {
      const subscriptions: unknown[] = [];
      function connection() {
        let busy = false;
        return Object.assign(new EventEmitter(), {
          end: vi.fn(),
          command(args: unknown[], callback: (error: null, result: object) => void) {
            // fb-watchman sends only one request per connection at a time.
            expect(busy, "a request is still pending on this connection").toBe(false);
            if (args[0] === "watch-project") callback(null, { watch: "/project" });
            else if (args[0] === "clock") {
              busy = true;
              setTimeout(() => {
                busy = false;
                callback(null, { clock: "c:1:2" });
              }, delay);
            } else if (args[0] === "subscribe") {
              subscriptions.push(args[3]);
              callback(null, {});
            }
          },
        });
      }
      const main = connection();
      const clock = connection();
      vi.mocked(createWatchmanClient).mockReturnValueOnce(main).mockReturnValueOnce(clock);
      const client = new WatchmanClient(createMockLogger());
      const subscription = { expression: ["name", "config.json", "wholename"], fields: ["name"] };
      const ready = client.watchProject("/project");
      await vi.advanceTimersByTimeAsync(5000);
      await ready;
      await client.subscribe("/project", "config", subscription, vi.fn());
      expect(clock.end).toHaveBeenCalledOnce();
      expect(main.end).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5000);
      await client.subscribe("/project", "second", subscription, vi.fn());
      const options = expected ? { ...subscription, since: expected } : subscription;
      expect(subscriptions).toEqual([options, options]);
    } finally {
      vi.useRealTimers();
    }
  },
);
