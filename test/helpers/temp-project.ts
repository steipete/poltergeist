import { mkdtempSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repo = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));

// Some runners put TMPDIR in the checkout. Config discovery would find our own project.
export function createTempProject(prefix: string): string {
  const errors: unknown[] = [];
  for (const base of [tmpdir(), dirname(repo), homedir()]) {
    try {
      const dir = realpathSync(base);
      if (dir === repo || dir.startsWith(repo + sep)) continue;
      return mkdtempSync(join(dir, prefix));
    } catch (error) {
      errors.push(error);
    }
  }
  throw new AggregateError(errors, "No writable project directory outside the checkout");
}
