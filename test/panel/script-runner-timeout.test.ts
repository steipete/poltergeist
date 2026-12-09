import { describe, expect, it, vi } from "vitest";

vi.mock("child_process", () => ({
  exec: (
    command: string,
    _options: unknown,
    callback: (error: Error | null, stdout: string, stderr: string) => void,
  ) => {
    const error = Object.assign(new Error(`Command failed: ${command}`), {
      code: null,
      signal: "SIGTERM",
      killed: true,
      stdout: "",
      stderr: "",
    });
    callback(error, "", "");
  },
}));

import { runStatusScript } from "../../src/panel/script-runner.js";

describe("script-runner timeout", () => {
  it("returns a non-zero code when exec fails with SIGTERM and code null", async () => {
    const result = await runStatusScript(
      {
        label: "hang",
        command: "sleep 30",
        timeoutSeconds: 1,
        maxLines: 2,
      },
      process.cwd(),
    );

    expect(result.exitCode).toBe(124);
  });
});
