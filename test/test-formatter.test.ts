import { expect, it } from "vitest";
import { formatTestOutput } from "../src/utils/test-formatter.js";

it.each([0, 1, 10, 20, 100])("interprets the entire failure count (%i)", (failed) => {
  const summary = `${failed} failed, 8 passed, ${failed + 8} total`;
  expect(formatTestOutput([`Tests: ${summary}`, "Time: 1.3 s"], "auto", "jest")).toEqual([
    `${failed === 0 ? "PASS" : "FAIL"} · ${summary} · 1.3 s`,
  ]);
});

it("recognizes failures at the end of a summary", () => {
  expect(formatTestOutput(["Tests: 3 passed | 10 failed"], "ts")).toEqual([
    "FAIL · 3 passed | 10 failed",
  ]);
});

it("keeps an unrecognized command or disabled formatter unchanged", () => {
  const lines = ["Tests: 10 failed, 1 passed"];
  expect(formatTestOutput(lines, "auto", "custom")).toEqual(lines);
  expect(formatTestOutput(lines, "none", "jest")).toEqual(lines);
});

it("keeps a Vitest failure visible after detailed output", () => {
  const lines = [
    "FAIL test/example.test.ts",
    "    Tests  4 failed | 6 passed (10)",
    "   Duration  147ms (tests 12%)",
  ];
  expect(formatTestOutput(lines, "auto", "pnpm exec vitest run")).toEqual([
    "FAIL · 4 failed | 6 passed (10) · 147ms",
  ]);
});

it("reads colored Vitest counts without confusing file totals and test totals", () => {
  const lines = [
    "Test Files  1 passed (1)",
    "  \u001b[2mTests\u001b[22m  \u001b[32m10 passed\u001b[39m (10)",
  ];
  expect(formatTestOutput(lines, "auto", "pnpm test")).toEqual(["PASS · 10 passed (10)"]);
});

it("does not label ordinary output as a successful test run", () => {
  const lines = ["Tests started", "Duration  1s"];
  expect(formatTestOutput(lines, "ts")).toEqual(lines);
});

it.each([
  ["Test Files  1 failed | 1 passed (2)", "Test Files 1 failed | 1 passed (2)"],
  ["Errors  1 error", "Errors 1 error"],
  ["Test Suites: 1 failed, 1 passed, 2 total", "Test Suites: 1 failed, 1 passed, 2 total"],
])("keeps a failed run visible when individual tests pass (%s)", (error, reason) => {
  expect(formatTestOutput([error, "Tests  1 passed (1)"], "ts")).toEqual([
    `FAIL · ${reason} · 1 passed (1)`,
  ]);
});

it("keeps a nonzero exit visible even without an error line", () => {
  expect(formatTestOutput(["Tests  1 passed (1)"], "ts", "vitest run", 1)).toEqual([
    "FAIL · exit 1 · 1 passed (1)",
  ]);
});

it("uses the final totals instead of log messages that mention tests", () => {
  const lines = ["Smoke tests: starting", "Tests: ready", "Tests  10 passed (10)"];
  expect(formatTestOutput(lines, "ts")).toEqual(["PASS · 10 passed (10)"]);
});

it("does not reduce a failed startup to a duration", () => {
  expect(formatTestOutput(["Time: 1.3 s", "Error: test runner missing"], "ts", "jest", 1)).toEqual([
    "FAIL · Error: test runner missing · 1.3 s",
  ]);
});

it("reads streamed workspace totals and keeps a failure visible across packages", () => {
  const lines = [
    "packages/app test: Tests: 1 failed, 8 passed, 9 total",
    "packages/app test: Time: 1.3 s",
    "packages/utils test: Tests: 9 passed, 9 total",
    "packages/utils test: Time: 0.2 s",
  ];
  expect(formatTestOutput(lines, "ts", "pnpm -r --stream test", 1)).toEqual([
    "FAIL · 1 failed, 8 passed, 9 total · 1.3 s",
  ]);
});

it("accepts timestamped Jest totals", () => {
  const lines = [
    "Dec 21 12:00:30 Tests: 2 failed, 8 passed, 10 total",
    "Dec 21 12:00:30 Time: 3.5 s",
  ];
  expect(formatTestOutput(lines, "ts")).toEqual(["FAIL · 2 failed, 8 passed, 10 total · 3.5 s"]);
});

it.each([
  ["Test run with 3 tests passed after 0.5 seconds.", "3 tests · 0.5s"],
  ["Executed 3 tests, with 0 failures in 0.5 seconds", "3 tests · 0 fail · 0.5s"],
  ["Test Suite 'All tests' passed", ""],
])("keeps a failing script exit visible after %s", (footer, details) => {
  const command = "swift test && ./check-coverage";
  const lines = [...Array<string>(1100).fill("building"), footer];
  const suffix = details ? ` · ${details}` : "";
  expect(formatTestOutput(lines, "auto", command)).toEqual([`PASS${suffix}`]);
  expect(formatTestOutput(lines, "auto", command, 2)).toEqual([`FAIL · exit 2${suffix}`]);
});
