# Compact test results in the panel

Use `formatter` on a [status or summary script](panel.md#configuration-poltergeistconfigjson) to condense test output. This leaves build logs and post-build output unchanged.

```json
{
  "statusScripts": [
    {
      "label": "Tests",
      "command": "pnpm exec vitest run",
      "formatter": "auto",
      "maxLines": 3,
      "cooldownSeconds": 600
    }
  ]
}
```

The default `auto` selects the Swift parser for commands containing `swift test`. Commands containing `vitest`, `jest`, `npm test` or `pnpm test` use the JavaScript parser. Use `swift` or `ts` to select a parser for a custom command, or `none` to show unformatted lines.

The Swift parser recognizes Swift Testing and XCTest summaries. The JavaScript parser reads Jest’s `Tests:` and `Time:` lines or Vitest’s `Tests` and `Duration` lines. Both `Tests: 10 failed, 8 passed` and `Tests  10 failed | 8 passed (18)` display `FAIL`. A failed suite or an unhandled Vitest error also marks the run as failed.

Both formatters report a nonzero script exit as a failure even when all individual tests passed. The panel looks for totals in the entire captured output before limiting the display to `maxLines` (up to 1,000 lines).
