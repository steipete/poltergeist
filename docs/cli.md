# CLI and configuration guide

Use `poltergeist` to configure and control builds. Run an executable with `polter`.

Use `poltergeist <command> --help` for command-specific options. Omit optional targets and filters to use their defaults. Explicit empty or whitespace-only values are errors, including those from unset shell variables. Pass a non-negative whole number to `clean --days`. Attach a dash-prefixed value with `=`, for example `--target=-app`. Use `polter app -- --help` to forward help to the executable.

## Project setup

Start in the project root.

```sh
poltergeist init --auto
poltergeist list
```

Automatic setup recognizes Swift, Node.js, Rust, Python, CMake, Make, and Go projects. It writes `poltergeist.config.json`; inspect the generated build commands and output paths before starting the daemon.

For CMake, the initializer can inspect an existing build tree or configure one.

```sh
poltergeist init --cmake
poltergeist init --cmake --cmake-no-configure
```

The second form skips automatic configuration. Use it with `--dry-run` to preview the configuration without creating a build directory. The initializer accepts `--preset` and `--build-dir` but does not use them to select a build tree. Review the generated targets before building.

When the initializer groups CMake watch patterns, it combines directories only where a single path segment varies. For example, sources in `src/core`, `src/ui` and `test/core` stay covered without adding `test/ui`. Directory names such as `src/codec{old,new}` are treated literally.

## Minimal configuration

An executable target identifies its build command, output and watched files.

```json
{
  "version": "1.0",
  "projectType": "node",
  "targets": [
    {
      "name": "app",
      "type": "executable",
      "buildCommand": "pnpm run build",
      "outputPath": "dist/app.js",
      "watchPaths": ["src/**/*.ts", "package.json"]
    }
  ]
}
```

Supported target types are `executable`, `app-bundle`, `library`, `framework`, `test`, `docker`, `custom`, `npm`, `cmake-executable`, `cmake-library`, and `cmake-custom`. The files in [examples](../examples/README.md) show complete configurations for common project layouts.

Changes to the selected configuration file reload while the daemon is running, including custom filenames and nested paths inside the watched project root. Filenames are matched literally, so characters such as `[` and `]` are supported. Target settings include environment variables, retry behavior, notification icons, post-build commands, log channels, and per-target settling or debounce intervals.

Watch patterns support brace alternatives, including empty alternatives: `src/{nested/,}*.ts` watches both `src/nested/*.ts` and `src/*.ts`. Escape literal commas or braces with a backslash (written as `\\` inside JSON strings). Empty expansions are ignored.

When startup waits for initial builds, it tracks each queued target from the start. Even an immediately completed build counts toward readiness, and a failed build rejects startup. Each distinct notifier receives the result once.

## Daemon and build commands

The daemon starts an initial build of each selected target after subscribing. A paused project skips this step. Startup returns before builds finish, and a failed first build leaves the daemon watching for fixes.

At startup, Poltergeist waits up to three seconds for Watchman’s initial clock so subscriptions can start with changes since that point. If the clock is unavailable, the subscription starts with a full scan.

| Command | Purpose |
| --- | --- |
| `poltergeist haunt` | Start the project daemon in the background |
| `poltergeist haunt --foreground` | Run the daemon in the current terminal |
| `poltergeist stop` | Stop the project daemon |
| `poltergeist restart` | Restart the project daemon |
| `poltergeist list` | List configured targets |
| `poltergeist build [target]` | Run a target build immediately |
| `poltergeist clean --dry-run` | Preview removal of stale state files |

`start` is an alias for `haunt`, and `rest` is an alias for `stop`. When several targets are enabled, pass `--target <name>` where supported or name the target directly for `build`.

## Fresh execution with `polter`

Run an executable target through `polter` instead of invoking its output directly. JavaScript outputs (`.js`, `.mjs`, and `.cjs`) run through Node.js and do not need executable permissions. This also applies when a target is missing and `polter` falls back to a local file such as `polter demo.cjs`.

```sh
polter app -- --help
```

`polter` checks the daemon state, waits for an in-progress build, reports failed builds, and then executes the configured `outputPath` with the remaining arguments. Use `--` before target flags that overlap with Polter's own options. Useful Polter controls include `--timeout`, `--no-wait`, `--no-logs`, and `--force`; run `polter --help` for the complete list.

## Logs, status, and automation

```sh
poltergeist status --verbose
poltergeist logs app --follow
poltergeist wait app
poltergeist build app --json
```

Set `logging.level` to `debug`, `info`, `warn`, or `error` to filter diagnostics. Only `logging.file` names a log file. Console commands leave project files named after log levels untouched.

`status`, `wait`, `build`, and `clean` provide JSON modes where supported. JSON mode writes results without progress banners. With `build --json`, child output goes to stderr. An idle wait returns `{"status":"idle"}` with the target when specified. A clean dry run reports candidates with zero removals. Empty logs return `[]`, and following logs writes one JSON record per line. Daemon diagnostics stay in the project daemon log when watching a single target so truncating build output cannot corrupt the stream.

Scripts can wait for a named target, inspect the result, or follow a target's build and test log channels without parsing the interactive panel.

`logs` preserves raw compiler output, including JSON diagnostics, alongside daemon records. Raw output appears with the `build` level; records naming another target are filtered out when you select a target.

Use `poltergeist panel` for the interactive dashboard. Its git summaries, status and summary scripts, log channels, and keyboard controls are documented in the [panel guide](panel.md). Live progress formats are described in [progress reporting](progress.md).

Pause automatic builds while keeping manual builds available.

```sh
poltergeist pause
poltergeist build app
poltergeist resume
```

See [pause and resume controls](pause-resume.md) for how pending changes are handled.

## Hot reload

Run a target in watch mode to restart it after each successful build.

```sh
polter app --watch
```

Use `--restart-signal` and `--restart-delay` when the process needs a particular shutdown sequence. To let the daemon manage restarts, set `autoRun` on an executable target.

```json
{
  "name": "server",
  "type": "executable",
  "buildCommand": "pnpm run build",
  "outputPath": "dist/server.js",
  "watchPaths": ["src/**/*.ts"],
  "autoRun": {
    "enabled": true,
    "restartSignal": "SIGTERM",
    "restartDelayMs": 250
  }
}
```

For app bundles, backend frameworks, simulators, or devices, keep the daemon responsible for building and put relaunch or deployment work in the target's build or post-build commands. Per-target `settlingDelay` and `debounceInterval` values can reduce duplicate work after large file changes.

Saving the configuration updates an existing executable target's build command, environment, output path, watch paths, and auto-run settings. An active build finishes with the settings it started with; subsequent builds and scheduled retries use the latest configuration. Changing a target's type replaces its specialized builder. Each successful build retains its output description and carries its own launch settings through a delayed restart, so a newer failed build cannot redirect that launch. Disabling auto-run cancels queued restarts and stops its child process. Configuration saves are applied in order, including saves made while a child is shutting down.

Configuration saves reload added, removed, or changed post-build hooks on existing executable targets. The previous hooks and formatter finish cancellation before replacement hooks become available. Settings and hooks on existing non-executable targets still require a daemon restart.

Post-build hook launch errors are recorded as failed hook results, and later hooks still run. Formatter launch or input errors produce a warning without terminating the daemon; when formatting fails, the hook's normal output remains available.

Stopping a target discards queued hooks and stops the active hook or formatter. On macOS and Linux, shutdown signals the owned process group and escalates to SIGKILL after one second if needed. If a hook cannot retire within two seconds or signaling fails, shutdown still attempts the remaining builders, targets, watcher, and state cleanup, then reports the errors. Configuration events arriving during shutdown do not create new targets.

Repeated successful builds with the same target configuration coalesce into one pending restart. A successful build with a new configuration starts a fresh restart delay, even when the delay value is unchanged.

## Troubleshooting

- Run `watchman --version` if the daemon cannot start watching.
- Run `poltergeist status --verbose` for daemon, target, and last-build details.
- Run `poltergeist logs <target> --follow` while reproducing a failed build.
- Run `poltergeist clean --dry-run` before removing stale state.
- Set `POLTERGEIST_LOG_LEVEL=debug` or pass `--verbose` when diagnosing daemon startup.

The interactive panel needs a real TTY; its input-debugging workflow is in [iTerm panel debugging](iterm-debugging.md).

### Build and execution reliability

Bun auto-detection accepts both `bun.lock` and `bun.lockb`; either lockfile triggers
dependency installation when it changes. Followed build logs resume from the start
after truncation or file replacement. A log write failure marks the build failed
and stops its child before another build can start. Signal-terminated `polter`
children return a failing exit status (128 plus the signal number on POSIX).
