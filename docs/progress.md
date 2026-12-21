---
summary: 'Build/test progress reporting in Poltergeist'
read_when:
  - 'adding progress indicators to builds'
  - 'debugging progress bars in the status panel'
---

# Progress Reporting

Run `poltergeist panel` to see live build and test progress.

## What is tracked

- **SwiftPM builds**: lines like `[12/50] Compiling Foo.swift` are parsed from stdout.
- **XCTest runs**: lines `Test Case '-[Suite testX]' passed/failed ...` increment the counter; the final `Executed N tests` summary supplies a total when present.
- **Vitest runs**: summary lines like `Tests 2 failed | 5 passed | 7 total` (or `Test Files … total`) are parsed; counts before `total` become the current value.

Each update writes a `progress` payload into the target’s state file:

- `current`, `total`, `percent`
- optional `label` (e.g., `Compiling Foo.swift` or `Test 3/20`)
- `updatedAt` ISO timestamp

## Where it shows up

- `poltergeist panel` shows the percentage and a progress bar while the build runs. Wider terminals also show counts and the label.
- `poltergeist status --json`: `lastBuild.progress` mirrors the same payload for consumers.

## Caveats

- Parsing is heuristic; non-Swift builders/tests need to emit `[n/total]` or adopt a future structured marker to be picked up.
- Repeated writes at the same percentage are throttled to one every 300 ms.

## Adding progress for other targets

Print lines such as `[3/10] Compiling app.c` to stdout. Keep the total stable across steps.
