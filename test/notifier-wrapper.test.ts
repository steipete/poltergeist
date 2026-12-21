import { expect, it, vi } from "vitest";
import notifier from "../src/utils/notifier-wrapper.js";

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("node-notifier", () => ({ default: { notify } }));

it("delivers every concurrent notification during the first import", async () => {
  const common = { title: "Test", timeout: 2 };
  const [available] = await Promise.all([
    notifier.isAvailable(),
    notifier.notify({ ...common, message: "app", icon: "fallback", appIcon: "app" }),
    notifier.notify({ ...common, message: "tests", icon: "tests", sound: false }),
  ]);

  expect(available).toBe(true);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledWith({ ...common, message: "app", appIcon: "app" });
  expect(notify).toHaveBeenCalledWith({ ...common, message: "tests", icon: "tests", sound: false });
});
