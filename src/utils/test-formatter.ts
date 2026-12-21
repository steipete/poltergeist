import { stripAnsi } from "./ansi.js";

export type FormatterKind = "auto" | "none" | "swift" | "ts";

/**
 * Format test output into a concise summary line.
 * Returns the original lines when no formatter applies.
 */
export function formatTestOutput(
  lines: string[],
  formatter: FormatterKind = "auto",
  command?: string,
  exitCode = 0,
): string[] {
  const effective = resolveFormatter(formatter, command);
  if (!effective || effective === "none") return lines;
  const sanitized = sanitizeLines(lines);
  const summary =
    effective === "swift" ? summarizeSwift(sanitized, exitCode) : summarizeTs(sanitized, exitCode);
  return summary ? [summary] : sanitized;
}

function sanitizeLines(lines: string[]): string[] {
  return lines.map((line) =>
    stripAnsi(line)
      .replace(/^[^\w]+/u, "")
      .trim(),
  );
}

function resolveFormatter(formatter: FormatterKind, command?: string): FormatterKind | null {
  if (formatter === "none") return "none";
  if (formatter !== "auto") return formatter;
  if (command) {
    const cmd = command.toLowerCase();
    if (cmd.includes("swift test")) return "swift";
    if (
      cmd.includes("vitest") ||
      cmd.includes("jest") ||
      cmd.includes("npm test") ||
      cmd.includes("pnpm test")
    )
      return "ts";
  }
  return null;
}

function summarizeSwift(lines: string[], exitCode: number): string | null {
  const passed = exitCode === 0 ? "PASS" : `FAIL · exit ${exitCode}`;
  const modern = lines.find((l) => /Test run with \d+ tests/i.test(l));
  if (modern) {
    const m = modern.match(/Test run with (\d+) tests.*(passed|failed).*after ([0-9.]+) seconds/i);
    if (m) {
      const tests = m[1];
      const status = m[2].toLowerCase() === "passed" ? passed : "FAIL";
      const duration = m[3];
      const parts = [status, `${tests} tests`, `${duration}s`];
      return parts.join(" · ");
    }
  }

  // Prefer the "Executed X tests..." line
  const reversed = [...lines].reverse();
  const exec = reversed.find((l) => /Executed\s+\d+\s+tests/i.test(l));
  const suite = reversed.find((l) => /Test Suite '.*' (passed|failed)/i.test(l));

  let tests: string | undefined;
  let failures: string | undefined;
  let duration: string | undefined;
  if (exec) {
    const m = exec.match(/Executed\s+(\d+)\s+tests,\s+with\s+(\d+)\s+failures.*in\s+([0-9.]+)/i);
    if (m) {
      tests = m[1];
      failures = m[2];
      duration = m[3];
    }
  }

  const status = failures !== undefined ? (failures === "0" ? "PASS" : "FAIL") : suiteStatus(suite);
  if (!status) return null;

  const parts: string[] = [status === "PASS" ? passed : status];
  if (tests !== undefined) parts.push(`${tests} tests`);
  if (failures !== undefined) parts.push(`${failures} fail`);
  if (duration) parts.push(`${duration}s`);

  // Include first failing test if any
  if (status === "FAIL") {
    const failing = lines.find((l) => /Test Case '.*' failed/i.test(l));
    if (failing) {
      const nameMatch = failing.match(/Test Case '(.*)' failed/i);
      if (nameMatch) parts.push(`(${nameMatch[1]})`);
    }
  }

  return parts.join(" · ");
}

function summarizeTs(lines: string[], exitCode: number): string | null {
  let summary: string | undefined;
  let runError: string | undefined;
  let time: string | undefined;
  let duration: string | undefined;
  const failedCount = /\b[1-9]\d*\s+failed\b/i;
  for (const line of lines) {
    // Workspace and timestamp prefixes vary. Require numeric totals after the label.
    const tests = line.match(
      /\bTests:?\s+(\d+\s+(?:failed|passed|skipped|todo|pending|total)\b.*)/i,
    )?.[1];
    if (tests && (!summary || (!failedCount.test(summary) && failedCount.test(tests)))) {
      if (summary) {
        time = undefined;
        duration = undefined;
      }
      summary = tests.replace(/\s+/g, " ");
    }
    time ??= line.match(/\bTime:\s+(.+)/i)?.[1];
    duration ??= line.match(/\bDuration\s+(\d\S*)/i)?.[1];

    // Vitest can fail during collection or after every individual test passed.
    const files = line.match(/\b(?:Test Files|Test Suites:)\s+\d+.*$/i)?.[0];
    if (files && failedCount.test(files)) runError = files.replace(/\s+/g, " ");
    runError ??= line.match(/\bErrors\s+[1-9]\d*\s+errors?\b/i)?.[0].replace(/\s+/g, " ");
  }

  if (!summary && !runError) {
    if (!exitCode) return time || null;
    if (!time && !duration) return null;
  }

  const failedTests = failedCount.test(summary ?? "");
  if (exitCode && !failedTests && !runError) {
    runError =
      lines.find((line) => /^(?:error|fatal)\b/i.test(line)) ??
      (!summary ? lines.find((line) => !/\b(?:Time:|Duration)\s+/i.test(line)) : undefined) ??
      `exit ${exitCode}`;
  }
  return [failedTests || runError ? "FAIL" : "PASS", runError, summary, time ?? duration]
    .filter(Boolean)
    .join(" · ");
}

function suiteStatus(line?: string): "PASS" | "FAIL" | null {
  if (!line) return null;
  if (/passed/i.test(line)) return "PASS";
  if (/failed/i.test(line)) return "FAIL";
  return null;
}
