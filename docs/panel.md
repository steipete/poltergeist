# Poltergeist Panel Guide

Run `poltergeist panel` from a project directory in an interactive terminal.

The header shows the project, branch, upstream status and build counts. Select a target to see its latest log lines. Select Summary to view Git changes or script output. Use `poltergeist panel --git-mode list` for a file list without AI summaries.

## Keybindings
- `↑/↓` move selection (targets → Summary row → custom summary rows).
- `←/→` when on Summary cycles summary modes (AI, Git, custom). On targets, cycles log channels (or toggles all/tests when only one channel).
- `p` pauses automatic builds. While paused, `r` resumes them. Otherwise `r` refreshes targets, Git and scripts.
- `s` starts or stops the daemon. `b` shows all log lines, `t` filters test lines and `d` dismisses the script banner.
- `q` / `Ctrl+C` exits.

Selected non-build channels take precedence over legacy build logs. When the selected channel has no unambiguous log file, the panel falls back to the target's legacy log, then the project log. A channel path that also belongs to another configured target is skipped to avoid displaying that target's output. The default build channel keeps its existing log precedence.

## Configuration (poltergeist.config.json)

Add scripts to a configuration you trust. Commands run in the project root and inherit the panel environment with `FORCE_COLOR=0`. The panel reads stdout and stderr with a 1 MiB buffer per stream. A timeout reports exit code 124. Other execution failures without a numeric code report 1.

```json
{
  "summaryScripts": [
    {
      "label": "Runtime",
      "command": "node --version",
      "placement": "row",
      "refreshSeconds": 1800
    }
  ]
}
```

Both script types require a `label` and a `command`. They accept `timeoutSeconds` (default 30), `maxLines` and a [test formatter](test-formatter.md). Script results are cached in memory. A forced refresh can run scripts before the cache expires.

| Setting | `statusScripts` | `summaryScripts` |
| --- | --- | --- |
| Placement | Under each named `targets` entry, or global if omitted | `"summary"` adds a tab, `"row"` adds a separate row |
| Refresh interval | `cooldownSeconds` defaults to 60, minimum 1 | `refreshSeconds` defaults to 1800, minimum 30 |
| Lines shown | 1 by default, maximum 10 | 10 by default, maximum 50 |

A summary script can set `countLabel` to a number or string for a badge, or `null` to hide it. If omitted, a first output line of `@count: 12` or `@badge: v3` becomes the badge and is removed from the body. That line counts toward `maxLines`.

## Terminal settings and diagnostics
- Set `POLTERGEIST_MONOCHROME=1` to disable panel colors. See [profiling](pitui.md) for refresh timings.
- `PI_HARDWARE_CURSOR=1` enables the hardware cursor when a component supplies a cursor position.
- `PI_CLEAR_ON_SHRINK=1` clears trailing content when a panel frame becomes shorter. Both settings remain disabled when unset or set to any value other than `1`.
- Renderer crash diagnostics are stored in `~/.poltergeist-panel/pi-tui-crash.log`. The directory and files are restricted to the current user (0700/0600 on POSIX; an explicit current-user-only ACL on Windows); unsafe existing paths, including macOS paths with extended ACLs, stop panel startup instead of falling back to shared temporary storage. Crash dumps can include displayed build logs, so inspect them before sharing.
- `PI_TUI_DEBUG_REDRAW=1` records renderer redraw diagnostics in the same private directory.

For missing keystrokes, see [debugging panel input](iterm-debugging.md). Raw input logs may contain sensitive text.
