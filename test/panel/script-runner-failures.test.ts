import { describe, expect, it, vi } from "vitest";
import { runStatusScript, runSummaryScript } from "../../src/panel/script-runner.js";

const { failure } = vi.hoisted(() => ({
  failure: {
    code: null as number | string | null | undefined,
    killed: false,
    signal: null as NodeJS.Signals | null,
  },
}));

vi.mock("child_process", () => ({
  exec: (
    _command: string,
    _options: unknown,
    callback: (error: Error, stdout: string, stderr: string) => void,
  ) => callback(Object.assign(new Error("Command failed"), failure), "", ""),
}));

describe("script execution failures", () => {
  it.each([
    { code: null, killed: true, signal: "SIGTERM" as const, expected: 124 },
    { code: null, killed: false, signal: "SIGTERM" as const, expected: 1 },
    { code: "ENOENT", killed: false, signal: null, expected: 1 },
    { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: false, signal: null, expected: 1 },
    { code: undefined, killed: false, signal: null, expected: 1 },
    { code: 2, killed: false, signal: null, expected: 2 },
    { code: 7, killed: true, signal: null, expected: 124 },
    { code: "3", killed: false, signal: null, expected: 3 },
  ])("reports $code / $signal / killed=$killed as $expected", async ({ expected, ...error }) => {
    Object.assign(failure, error);
    for (const run of [runStatusScript, runSummaryScript]) {
      const result = await run({ label: "check", command: "check" }, process.cwd());
      expect(result.exitCode).toBe(expected);
      expect(result.lines).toEqual(["Error: Command failed"]);
    }
  });
});
