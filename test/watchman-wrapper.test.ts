import { afterEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  let release!: () => void;
  const loading = new Promise<void>((resolve) => {
    release = resolve;
  });
  const on = vi.fn();
  const once = vi.fn();
  const command = vi.fn((_args, callback) => callback(null, { version: "fixture" }));
  const end = vi.fn();
  const Client = vi.fn(function () {
    return { on, once, command, end };
  });
  return { release, loading, on, once, command, end, Client };
});

vi.mock("fb-watchman", async () => {
  await mock.loading;
  return { default: { Client: mock.Client } };
});

import { createWatchmanClient } from "../src/utils/watchman-wrapper.js";

afterEach(() => mock.release());

it("waits for the same pending client when registering listeners and sending commands", async () => {
  const client = createWatchmanClient();
  const listener = vi.fn();
  client.on("error", listener);
  client.on("subscription", listener);
  const responses: unknown[] = [];
  const requests = ["version", "get-sockname"].map((name) =>
    client.command([name], (error, response) => responses.push(error ?? response)),
  );
  mock.release();
  try {
    await Promise.all(requests);
    expect(mock.Client).toHaveBeenCalledTimes(1);
    expect(mock.on).toHaveBeenCalledWith("error", listener);
    expect(mock.on).toHaveBeenCalledWith("subscription", listener);
    expect(mock.command).toHaveBeenCalledTimes(2);
    expect(responses).toEqual([{ version: "fixture" }, { version: "fixture" }]);
  } finally {
    await client.end();
  }
});

it("forwards subscription fields and omits unset optional arguments", async () => {
  mock.release();
  mock.command.mockClear();
  const client = createWatchmanClient();
  const callback = vi.fn();
  const base = { expression: ["true"], fields: ["name"] };
  const options = {
    ...base,
    relative_root: "src",
    since: "c:1",
    defer: ["update"],
    drop: ["build"],
  };
  try {
    await client.subscribe("/root", "full", options, callback);
    await client.subscribe("/root", "minimal", { ...base, since: "" }, callback);
    await client.unsubscribe("/root", "full", callback);
    expect(mock.command.mock.calls).toEqual([
      [["subscribe", "/root", "full", options], callback],
      [["subscribe", "/root", "minimal", base], callback],
      [["unsubscribe", "/root", "full"], callback],
    ]);
  } finally {
    await client.end();
  }
});

it("closes a connection that finishes socket discovery after shutdown", async () => {
  mock.release();
  mock.once.mockClear();
  mock.end.mockClear();
  mock.command.mockImplementationOnce(() => {});
  const client = createWatchmanClient();
  await client.command(["clock", "/project"], vi.fn());
  await client.end();
  expect(mock.end).toHaveBeenCalledOnce();
  const connect = mock.once.mock.calls.find(([event]) => event === "connect")?.[1];
  expect(connect).toBeTypeOf("function");
  connect();
  expect(mock.end).toHaveBeenCalledTimes(2);
});
