# Contributing to Poltergeist

Use Node.js 24 or newer and pnpm 11. The package manager version is pinned in [package.json](package.json). Install [Watchman](https://facebook.github.io/watchman/docs/install) to exercise the daemon with real file changes.

## CLI development

Run these commands from the repository root. Build before running tests because the CLI integration tests execute the files in `dist/`.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run lint
pnpm run typecheck
pnpm test --run
pnpm run test:coverage
```

To work on the execution wrapper, rebuild after editing the source, then run the relevant tests.

```sh
pnpm run build
pnpm exec vitest run test/polter-command.test.ts test/polter-fallback.test.ts
```

Tests that depend on missing project configuration should use `createTempProject`. A runner can put its temporary directory inside the checkout, where config discovery would pick up the repository's own targets. For CLI tests, `runPolter` launches the built wrapper with a separate state directory and captures output until the process closes.

## Where to make a change

| Area | Source |
| --- | --- |
| CLI commands and options | `src/cli/`, `src/cli-shared/` |
| Artifact freshness, execution and restart | `src/polter/` |
| Target lifecycle and file watching | `src/core/`, `src/watchman.ts` |
| Scheduling and prioritization | `src/build-queue.ts`, `src/priority-engine.ts` |
| Target implementations | `src/builders/` |
| Shared state and configuration | `src/state.ts`, `src/config.ts`, `src/types.ts` |
| Terminal dashboard | `src/panel/` |
| Menu bar app | `apps/mac/Poltergeist/` |

For the menu bar app, use Xcode 27 and the [pinned Swift lint tools](apps/mac/README.md#code-quality-tools). CI builds both Mac architectures and runs the Swift tests on Apple Silicon. Keep Swift 6 concurrency checks enabled.

## Pull requests

Start a focused branch from `main`. Use a Conventional Commit subject, describe the behavior and include the commands you ran. For a bug fix, add a regression test that fails on the old code. Include before and after images for UI changes, using synthetic project data.

Keep the public API, command output and state format compatible. Use strict types and fix the cause of lint or compiler errors. Update the [CLI guide](docs/cli.md) or [panel guide](docs/panel.md) for behavior changes. Maintainers add changelog entries when landing contributions.

For release preparation and artifact verification, see the [release checklist](docs/release.md).
