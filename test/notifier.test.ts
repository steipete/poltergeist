import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildNotifier } from "../src/notifier.js";
import notifier from "../src/utils/notifier-wrapper.js";

vi.mock("../src/utils/notifier-wrapper.js", () => ({ default: { notify: vi.fn() } }));

const all = { enabled: true, buildStart: true, buildFailed: true, buildSuccess: true };

describe("BuildNotifier", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("POLTERGEIST_NOTIFICATIONS", undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, "CLI Target", "B".repeat(100)])(
    "starts a build with label %s",
    async (label) => {
      const project = "A".repeat(100);
      await new BuildNotifier(all).notifyBuildStart("cli", project, label);
      expect(notifier.notify).toHaveBeenCalledWith({
        title: `🔨 ${project} - ${label ?? "cli"}`,
        message: "Build started...",
        sound: false,
        icon: "🔨",
        timeout: 2,
      });
    },
  );

  it.each([
    { enabled: false, events: true, env: undefined },
    { enabled: true, events: false, env: undefined },
    { enabled: true, events: undefined, env: undefined },
    { enabled: true, events: true, env: "false" },
  ])("respects notification settings %j", async ({ enabled, events, env }) => {
    vi.stubEnv("POLTERGEIST_NOTIFICATIONS", env);
    const subject = new BuildNotifier({
      enabled,
      buildStart: events,
      buildFailed: events,
      buildSuccess: events,
    });
    await subject.notifyBuildStart("cli", "Project");
    await subject.notifyBuildFailed("Failed", "Error");
    await subject.notifyBuildComplete("Success", "Done");
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it("routes each independently enabled build event", async () => {
    for (const flag of ["buildStart", "buildFailed", "buildSuccess"] as const) {
      vi.clearAllMocks();
      const subject = new BuildNotifier({ enabled: true, [flag]: true });
      await subject.notifyBuildStart("cli", "Project");
      await subject.notifyBuildFailed("Failed", "Error");
      await subject.notifyBuildComplete("Success", "Done");
      const titles = {
        buildStart: "🔨 Project - cli",
        buildFailed: "Failed",
        buildSuccess: "Success",
      };
      expect(notifier.notify).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: titles[flag] }),
      );
    }
  });

  it.each([
    ["notifyBuildFailed", "failureSound", "Basso", "❌", 10],
    ["notifyBuildComplete", "successSound", "Glass", "✅", 3],
  ] as const)(
    "%s uses the configured sound and icon or its own defaults",
    async (method, soundKey, sound, icon, timeout) => {
      const input = { title: "Build", message: "Result", timeout };
      await new BuildNotifier(all)[method](input.title, input.message);
      expect(notifier.notify).toHaveBeenLastCalledWith({ ...input, sound, icon });
      const custom = new BuildNotifier({ ...all, [soundKey]: "Hero" });
      await custom[method](input.title, input.message, "/project/icon.png");
      expect(notifier.notify).toHaveBeenLastCalledWith({
        ...input,
        sound: "Hero",
        appIcon: "/project/icon.png",
      });
    },
  );

  it.each([
    [[], "Watching  for changes"],
    [["cli"], "Watching cli for changes"],
    [["cli", "app", "test"], "Watching cli and app and test for changes"],
  ] as const)("announces daemon startup for %j", async (targets, message) => {
    await new BuildNotifier(all).notifyPoltergeistStarted([...targets]);
    expect(notifier.notify).toHaveBeenCalledWith({
      title: "👻 Poltergeist Started",
      message,
      sound: false,
      timeout: 3,
    });
  });

  it("announces daemon shutdown", async () => {
    await new BuildNotifier(all).notifyPoltergeistStopped();
    expect(notifier.notify).toHaveBeenCalledWith({
      title: "💤 Poltergeist Stopped",
      message: "File watching has been stopped",
      sound: false,
      timeout: 3,
    });
  });

  it("suppresses both daemon events when disabled", async () => {
    const subject = new BuildNotifier({ enabled: false });
    await subject.notifyPoltergeistStarted(["cli"]);
    await subject.notifyPoltergeistStopped();
    expect(notifier.notify).not.toHaveBeenCalled();
  });
});
