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

The Swift parser recognizes Swift Testing and XCTest summaries. The JavaScript parser looks for `Tests:` and `Time:` lines. If the parser cannot find a summary, the panel shows the first lines up to `maxLines`.
