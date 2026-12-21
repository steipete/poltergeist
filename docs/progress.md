---
summary: 'Build and test progress in target state'
read_when:
  - 'adding progress indicators to builds'
  - 'reading build progress from the CLI'
---

# Build and test progress

During a build, run `poltergeist status --json` and inspect the target’s `lastBuild.progress`. The panel shows build status and log lines. Read the JSON for numeric progress.

For a custom build, print a line such as `[3/10] Compiling app.c` to stdout. Keep the total stable across steps. The builder also recognizes SwiftPM counters, XCTest case results and totals, and Vitest lines such as `Tests 2 failed | 5 passed | 7 total`.

The state file records `current`, `total`, `percent`, an optional `label` and an ISO timestamp in `updatedAt`. Progress is optional because the parser depends on the tool’s output. The builder throttles repeated writes at the same percentage.
