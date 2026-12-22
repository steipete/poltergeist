# Changelog

## [Unreleased]

## [2.2.0] - 2026-12-22

**Highlights:** The daemon now builds selected targets on startup, so you can run a fresh project before the first edit. CLI JSON output stays parseable, and blank arguments no longer trigger unintended builds.

- Build selected targets on daemon startup without waiting for the first edit. Paused projects stay idle and a failed first build leaves the watcher running.
- Keep build, clean, wait and log JSON output free of progress messages, including empty results and dry runs.
- Separate daemon and build logs to prevent NUL bytes after a targeted rebuild, and avoid reporting normal Watchman shutdown as an error.
- Reject blank targets, configuration paths and option values before running commands. Reject negative and malformed cleanup ages. Show command-specific help and list pause and resume in the main help.

## [2.1.15] - 2026-12-21

**Highlights:** CLI logging now preserves project files named `debug`, `info`, `warn`, or `error`. This release also fixes missed build failures and patches security issues in semver, minimatch, and cross-spawn.

- Prevent CLI commands from truncating project files named `debug`, `info`, `warn`, or `error`. Bun console loggers now honor individual log levels and accept messages immediately.
- Wait for Watchman’s initial clock before subscribing so startup does not accidentally request a full scan or reuse a late response.
- Wait for every queued startup build even when targets finish immediately, report early failures, and deliver build notifications once.
- Deliver concurrent startup notifications, preserve the first build process error, and prevent false passes in the panel for failed Swift, Jest and Vitest scripts.
- Show failed CLI builds and targets without application metadata correctly in the macOS monitor.
- Show the current pause flag in the terminal panel so pressing `r` resumes builds after `p` even when the daemon runs separately.
- Report timed-out panel status and summary scripts as failures; handle launch and output-buffer errors without hiding failures. Thanks @SebTardif!
- Keep every requested CMake source directory under watch when paths vary in more than one segment or contain punctuation.
- Run non-executable `.cjs` scripts through Node when `polter` falls back to a local file without a configured target.
- Update semver to 7.8.6 for GHSA-rfgr-cjwv-66j6, refresh file matching and terminal rendering dependencies, and remove an unused atomic-write dependency. Thanks @dependabot!
- Patch minimatch cache poisoning and refresh glob, terminal UI, regex, and Vite dependencies while preserving Node.js 24 support. Thanks @dependabot!
- Pin development-tool subprocess spawning to patched cross-spawn 7.1.2, fixing Windows batch-command and argument injection vulnerabilities.
- Update glob and override TypeDoc’s minimatch to include denial-of-service fixes; refresh terminal UI, command parsing, regex, PostCSS, lint/format and test tooling while preserving Node.js 24 and TypeScript 6 compatibility. Thanks @dependabot!
- Refresh terminal UI, logging, Vite, Node.js types, PostCSS, lint/format tooling, and setup-go while retaining Node.js 24 and the existing security fixes. Thanks @dependabot!
- Build the Go example with patched Go 1.27.4 while preserving its Go 1.22 language minimum.

## [2.1.14] - 2026-11-15

**Highlights:** Hardened configuration discovery, child-process failure reporting, and build-log handling, with refreshed runtime dependencies.

- Stop configuration discovery at UNC and extended-path roots; preserve signalled child exit failures; capture build-log write errors without crashing the watcher; resume log following after truncation or replacement; detect modern Bun text lockfiles. Thanks @SebTardif! #308 #309 #310 #311 #312
- Refresh compatible terminal UI, glob, utility, spinner, Vite, and lint tooling dependencies while retaining Node.js 24.0 support. Thanks @dependabot!
- Pin CI, release verification, and local macOS lint tools to checksum-verified SwiftLint 0.65.1 and Apple swift-format 604.0.0.
- Update glob, es-toolkit, Node.js types, PostCSS, Oxfmt, and Oxlint while retaining the Node.js 24.0 minimum. Thanks @dependabot! #300 #301 #302 #303 #304 #306
- Refresh the terminal panel, regular-expression parser, and Vite while preserving Node.js 24 compatibility. Thanks @dependabot! #294 #295 #296

## [2.1.13] - 2026-10-26

**Highlights:** Updated runtime logging dependencies while preserving Node.js 24 compatibility.

- Updated LogTape, PostCSS, Oxfmt, and Oxlint to compatible releases while preserving Node.js 24 and Vitest 4 support.

## [2.1.12] - 2026-10-23

**Highlights:** Fixed background daemon startup and compiler log rendering, and included security fixes for the Go example and Vitest development tooling.

- Fix background daemon startup on Windows and from installation paths containing spaces. Thanks @SebTardif.
- Preserve raw compiler output and JSON diagnostics in `poltergeist logs` without crashing on non-daemon JSON. Thanks @SebTardif.
- Security: select Go 1.27.3 for the Go CLI example to include the GO-2026-6809 certificate validation fix while preserving its Go 1.22 language minimum.
- Security: update Vitest and its coverage tooling to 4.1.12 to fix manual mock code injection and Windows redirect path traversal in development tooling.

## [2.1.11] - 2026-10-20

**Highlights:** Fixed two documentation-renderer denial-of-service vulnerabilities, refreshed terminal panel dependencies, and strengthened macOS release verification.

- Updated markdown-it to 14.3.3 to fix denial-of-service vulnerabilities in multiline link references and inline HTML parsing. Thanks @dependabot.
- Updated the terminal panel's pi-tui dependency to 1.3.0 while preserving Node.js 24 compatibility. Thanks @dependabot.
- Move macOS CI and release jobs to Xcode 27, preserve macOS 15 app and macOS 13 CLI support, verify Intel CLI execution with Rosetta, and cover signed macOS artifacts in non-publishing release dry runs.
- Make Swift lint, format, and runtime test failures fail CI instead of reporting success.
- Fix Swift regression tests to use fixed progress and heartbeat clocks and resolve dynamic system colors before inspecting their color space.

## [2.1.10] - 2026-10-16

**Highlights:** Refreshed compatible dependencies and validated release packaging, with npm publication now handled by GitHub Actions.

- Updated compatible LogTape, terminal UI, Zod, PostCSS, and lint/format tooling dependencies while preserving Node.js 24 compatibility. Thanks @dependabot.
- Added a build-only release workflow dry run to validate and package CLI changes without publishing.
- Moved verified npm tarball publication to GitHub Actions trusted publishing and added notarization authentication preflights.

## [2.1.9] - 2026-10-11

**Highlights:** Watch globs and selected log channels behave correctly, rebuilds and shutdowns retire stale work reliably, and source-map dependencies include denial-of-service security fixes.

- Fixed empty alternatives and escaped separators in watch globs, and selected log channels being masked by legacy or other targets' logs. Thanks @rudycelekli.
- Fixed duplicate builds for coalesced queued changes, cancellation of deferred rebuilds, and debounce timers losing newer pending work. Thanks @rudycelekli.
- Fixed colliding watch subscription names, removed targets receiving shared watch events, and concurrent Watchman initialization. Thanks @rudycelekli.
- Fixed hot reload for custom and nested configuration filenames, including literal glob characters. Thanks @rudycelekli.
- Reloaded changed executable post-build hooks, cancelled obsolete hook queues, and awaited hook/formatter retirement before replacement; kept independent shutdown cleanup running after errors. Thanks @rudycelekli.
- Fixed managed child termination returning before exit and signal-terminated commands being reported as successful. Thanks @rudycelekli.
- Fixed synchronous atomic writes in ESM and launching non-executable CommonJS artifacts through Node.js. Thanks @rudycelekli.
- Updated the remaining source-map-js dependency to 1.2.2 for its indexed source-map denial-of-service fix, plus eligible pi-tui, LogTape, arkregex, and Vite releases. Thanks @dependabot.
- Updated fb-watchman and Node.js types, plus compatible BSER, Chai, Nano ID, and tinyrainbow dependencies; retained Node.js 24, TypeScript 6, and Vitest 4.
- Updated pi-tui, LogTape, arkregex, Node.js types, Vite, Oxfmt, Oxlint, and PostCSS within the release-age policy; retained TypeScript 6 and the Node.js 24 runtime floor. Thanks @dependabot.

## [2.1.8] - 2026-10-01

**Highlights:** Build hooks no longer crash the daemon, notifications stay scoped to each instance, and standalone macOS executables are signed and notarized.

- Fixed daemon crashes on post-build hook or formatter launch errors and broken formatter input pipes; drain formatter stderr so verbose formatters cannot stall the hook queue.
- Fixed duplicate build notifications, notifications leaking between Poltergeist instances, and missing error notifications for additional recipients.
- Signed and notarized both standalone macOS CLI executables, enforced macOS 13 CLI / macOS 15 app deployment targets, and staged release artifacts for verification before publication.
- Updated transitive brace-expansion and markdown-it dependencies to include upstream security fixes. Thanks @dependabot.
- Updated pi-tui, LogTape, arkregex, Chalk, Vite, Oxfmt, Oxlint, and Node.js types to current compatible releases. Thanks @dependabot.
- Updated pi-tui to 0.99.1 and refreshed compatible dependency resolutions while retaining the Node.js 24 runtime floor.

## [2.1.7] - 2026-09-07

**Highlights:** Configuration edits reliably update executable builds and auto-run restarts, including overlapping saves and delayed shutdowns.

- Fixed executable configuration reloads retaining old build commands, environment, output paths, and auto-run settings; each successful artifact now retains its launch settings through queued restarts. Thanks @devYRPauli for the original report and reproductions.
- Serialized configuration reloads and preserved the configuration watch across target refreshes so rapid or repeated edits keep the latest subscriptions.
- Kept scheduled retries on the latest target definition, replaced specialized builders when target types change, and preserved each completed build's output description.
- Hardened panel crash diagnostics with private per-user storage and preserved hardware-cursor and clear-on-shrink settings while upgrading pi-tui to 0.85.1. Thanks @dependabot.
- Serialized CMake targets sharing a generated build tree to prevent concurrent builds from corrupting common outputs.
- Fixed forced termination of auto-run children that ignore graceful shutdown signals.
- Updated compatible runtime and development dependencies, including LogTape, PostCSS, es-toolkit, pi-tui, Zod, Node.js types, Oxfmt, Oxlint, and tsx; refreshed pnpm and the UUID override. Thanks @dependabot.
- Stabilized CLI smoke and foreground-daemon integration tests, including a real hot-reload build artifact, and aligned contributor setup with Node.js 24 and pnpm.
- Removed obsolete macOS Swift package pins while retaining TypeScript 6 for TypeDoc compatibility.

## [2.1.6] - 2026-08-08

- Removed the obsolete scoped-commit helper and allowed standard Git commands in isolated worktrees.

### Documentation

- Reworked the README around installation, first-run success, and progressive links to focused CLI and configuration guidance.

### Fixed

- Fixed `clean` resolving every state file through a `StateManager` rooted at the current project, so files belonging to other projects were skipped and, when target names collided, the current project's file was removed while the output named a different one. Thanks @devYRPauli.
- Waited for captured build logs to flush before reporting build completion so immediate readers do not observe empty or truncated files.
- Restored TypeDoc API generation after the legacy documentation prune, repaired stale README links, and documented the TypeScript 6.x compatibility pin pending TypeDoc support for the TypeScript 7 compiler API.

### Maintenance

- Updated compatible runtime and development dependencies, including pi-tui, Node.js types, Oxfmt, Oxlint, PostCSS, tsx, and Vite.

## [2.1.5] - 2026-08-02

### Fixed

- Corrected the exported `discoverStates()` map-key contract to use full stored target names, preventing hyphenated targets such as `app-bundle` and `test-bundle` from truncating and colliding. Thanks @devYRPauli.
- Fixed `Poltergeist.listAllStates()` always returning an empty array; it rebuilt state paths through a `StateManager` rooted at `/` instead of reading the discovered files.

### Maintenance

- Stabilized universal Bun binary packaging by stripping cross-compiled ad-hoc signatures before `lipo` assembly and re-signing the combined binaries.
- Updated runtime and development dependencies, including Chalk 6, pi-tui 0.83, LogTape 2.3, Vite 8.2, pnpm 11, and current Oxc tooling.

## [2.1.4] - 2026-07-19

### Highlights

- Restored trusted macOS app distribution with Developer ID signing, hardened runtime, notarization, stapling, and fail-closed release verification.

### Fixed

- Repaired the tag workflow so the complete app bundle is sealed with the personal Developer ID identity instead of retaining the linker-generated ad-hoc signature shipped in v2.1.3.
- Added pre-publication checks for the bundle identifier, signing authority, team, hardened runtime, stable designated requirement, strict resource seal, notarization ticket, and Gatekeeper acceptance.

### Maintenance

- Documented the release certificate and App Store Connect credential contract and added shell and workflow lint coverage for the signing path.

## [2.1.3] - 2026-07-17

### Highlights

- Restored native `polter` argument handling for current Bun standalone binaries and Homebrew slices.
- Refreshed the panel runtime and release toolchain for current dependency releases.

### Fixed

- Normalized `polter` entrypoint detection across Node.js, older Bun binaries, current Bun virtual paths, and architecture-suffixed Homebrew slices.
- Stabilized build-error persistence coverage so asynchronous state writes are verified reliably.

### Maintenance

- Updated compatible runtime dependencies, including `pi-tui`, LogTape, arkregex, es-toolkit, and ora, and removed obsolete Picomatch packages.
- Updated development tooling, including Node.js types, tsgo, Oxfmt, Oxlint, PostCSS, tsx, TypeDoc, Vite, and pnpm.
- Updated GitHub Actions checkout and Node.js setup actions, standardized release titles, aligned Homebrew tap references, and added an explicit Oxfmt configuration for warning-free checks.

## [2.1.2] - 2026-06-11

- Fixed Watchman exclusion conversion so file-extension globs like `*.log` match files at any depth instead of directory contents. Thanks @devYRPauli.
- Fixed CMake project discovery so generated build-system utility targets and annotated default targets are not treated as project targets.
- Fixed standalone `polter` version reporting by sharing the CLI's compile-time package metadata.
- Fixed compiled `polter` packaging so the Homebrew binary runs, with release smoke tests for both CLI executables.
- Excluded nested macOS metadata files from published npm tarballs.
- Updated runtime dependencies and build/release tooling, including the maintained `pi-tui` package, Node.js 24 baseline, tsgo, oxlint/oxfmt, and automated Homebrew tap updates.

## [2.1.1] - 2025-11-25

- Version reporting now matches the 2.1 line (CLI and binaries print 2.1.1).
- Panel foundation (beta): rebuilt on `@mariozechner/pi-tui` with auto-refresh, scrollable per-target log tails, sticky controls, and git summaries via `--git-mode ai|list`, plus alt-screen default, tagline/home-path shortening, ahead/behind badges, compressed separators, and clean redraws.
- Interactive controls: start/stop and pause/resume hotkeys with width-aware control lines; calmer launches that clear the screen and keep spacing tight on narrow terminals.
- Progress + logs: build/Vitest/XCTest progress bars now ASCII-safe; script banners move inline, failure hints surface in logs, and dirty-file/log panes clamp to available width.
- Project init: auto-detects Swift/mixed/CMake projects, runs the CMake analyzer with preset/generator support, and can auto-add inferred targets.
- Smarter rebuild scheduling: debounced build scheduler, rebuild queue on scheduling changes, config-reload orchestrator, and watch-service refresh/re-subscribe when configs change.
- CMake analyzer upgrades: split build query/parser helpers, improved target generation, and clearer error reporting for CMake users.
- Resilience & wrapper: daemon state dir falls back to temp on Windows; detached daemon handling tightened; stale/lock recovery hints and improved “stale binary” guidance.
- CLI registry & JSON: centralized command registry drives help text/option metadata; JSON output for `wait`/`clean`; descriptors tested and aligned across commands.
- Tooling & docs: npm builder streams logs; Swift/XCTest progress parser hardened; notifier typing fixed; panel docs refreshed; AGENTS/tools blocks synced; dependency/workflow updates keep pnpm-first defaults.

## [2.1.0] - 2025-11-25

- Panel foundation (beta): rebuilt on `@mariozechner/pi-tui` with auto-refresh, scrollable per-target log tails, sticky controls, and git summaries via `--git-mode ai|list`, plus alt-screen default, tagline/home-path shortening, ahead/behind badges, compressed separators, and clean redraws.
- Interactive controls: start/stop and pause/resume hotkeys with width-aware control lines; calmer launches that clear the screen and keep spacing tight on narrow terminals.
- Progress + logs: build/Vitest/XCTest progress bars now ASCII-safe; script banners move inline, failure hints surface in logs, and dirty-file/log panes clamp to available width.
- Project init: auto-detects Swift/mixed/CMake projects, runs the CMake analyzer with preset/generator support, and can auto-add inferred targets.
- Smarter rebuild scheduling: debounced build scheduler, rebuild queue on scheduling changes, config-reload orchestrator, and watch-service refresh/re-subscribe when configs change.
- CMake analyzer upgrades: split build query/parser helpers, improved target generation, and clearer error reporting for CMake users.
- Resilience & wrapper: daemon state dir falls back to temp on Windows; detached daemon handling tightened; stale/lock recovery hints and improved “stale binary” guidance.
- CLI registry & JSON: centralized command registry drives help text/option metadata; JSON output for `wait`/`clean`; descriptors tested and aligned across commands.
- Tooling & docs: npm builder streams logs; Swift/XCTest progress parser hardened; notifier typing fixed; panel docs refreshed; AGENTS/tools blocks synced; dependency/workflow updates keep pnpm-first defaults.

## [2.0.0] - 2025-11-06

- Added hot-reload `polter --watch` flag with restart signal/delay options to keep executables fresh after successful builds
- Introduced config-driven `autoRun` for executable targets so the daemon can relaunch binaries automatically after builds
- Refactored launch handling into shared utilities and added regression tests covering watch mode parsing, launch prep, and the executable runner life cycle
- Auto-detect Go `cmd/<name>/main.go` projects during `poltergeist init --auto`, generating runnable binaries in `dist/bin/`
- Extend the TypeScript example harness to cover the new Go CLI project with tokenized rebuild verification
- Documented hot reload workflows in README, covering daemon setup and multi-target tuning

## [1.9.0] - 2025-11-06

- Replaced the legacy example shell runner with a TypeScript harness that logs structured results to docs/test-e2e-report.json
- Added brace-aware glob expansion so Watchman subscriptions fire reliably across mixed-language targets
- Updated CLI defaults to emit enabled Node targets with separate TypeScript/JavaScript watch paths and aligned tests
- Modernized the CMake builder to use ESM-friendly child_process imports and run library/executable builds without bailing
- Introduced AGENTS.md guidance (symlinked from CLAUDE.md) and removed examples/run-all-examples.sh in favour of the new workflow

## [1.8.0] - 2025-08-09

- Target-specific log files in `/tmp/poltergeist/` with plain text format (80% size reduction)
- Separate log file per target matching state file naming: `{projectName}-{hash}-{target}.log`
- Plain text log format for zero parsing overhead: `timestamp level: message`
- Fixed Bun.spawn stdio configuration error - daemon now starts correctly with log file redirection
- Proper file handle wrapping with `Bun.file()` for Bun runtime compatibility
- Improved daemon spawning reliability for Bun standalone binaries
- Polter waits for builds when lock file exists regardless of state (handles any stuck build scenario)
- Detects stuck build processes from error patterns and provides tool-specific recovery commands
- Generic lock detection works with any build system (SwiftPM, Make, Cargo, npm, etc.)

## [1.7.2] - 2025-08-09

- Fixed polter binary not being built during release process - Homebrew users now get working polter command
- Updated build script to build both poltergeist and polter binaries
- Added comprehensive release checklist to prevent future release mistakes

## [1.7.1] - 2025-08-09

- Fixed version string to be compile-time constant - binary no longer reads version from filesystem

## [1.7.0] - 2025-08-09

- Clear differentiation between `polter` and `poltergeist` help messages
- Watchman incremental updates - only changed files detected, not full file lists
- Bun binary compilation - resolved `import.meta.url` issues
- Performance for large projects (e.g., VibeTunnel with 489+ Swift files)
- IPC communication for both Node.js and Bun runtimes
- Startup timeout increased to 60s for complex projects

## [1.6.3] - 2025-08-08

- Real-time build output streaming during execution
- Manual build command with `--verbose` and `--json` options
- Inline error diagnostics with context in build failures
- Automatic rebuild attempts for recent failures when running `polter`
- Enhanced error persistence in state files for quick diagnosis
- Improved error messages with timestamps and actionable next steps
- Better build output capture for error diagnosis
- AI agents now get immediate feedback when builds fail

## [1.6.2] - 2025-08-08

- Fixed `polter` command not executing when installed globally via npm
- Proper detection of execution context for symlinks and global packages
- Fixed silent exit issue when `polter` was invoked globally

## [1.6.1] - 2025-08-07

- `poltergeist polter` subcommand for Homebrew compatibility
- Configurable daemon startup timeout via environment variable
- Automatic retry with exponential backoff for daemon startup
- Default daemon timeout increased from 10s to 30s
- Better error messages when daemon startup fails
- Eliminated code duplication in polter command
- Improved cross-platform path handling

## [1.6.0] - 2025-08-07

- `--verbose` flag for status command with detailed build statistics
- `-v` as version shorthand for all commands
- NPM builder support with automatic package.json detection
- Self-building capability for Poltergeist development
- Executable targets in configuration for `polter` command
- Unified output formatting with consistent prefixes
- Major CLI redesign with modern, consistent format
- CLIFormatter utility for unified help displays
- Commands organized into logical groups
- Fixed daemon detection with proper heartbeat checking
- Binary discovery in subdirectories
- Standardized CLI output and flag conventions

## [1.5.1] - 2025-08-03

- Replaced Pino with LogTape for zero-dependency logging
- Updated logger unit tests for LogTape compatibility
- Fixed linting issues in logger implementation

## [1.5.0] - 2025-01-02

- Full Windows 10/11 support with cross-platform compatibility
- Homebrew installation method for macOS ARM64 users
- **Breaking**: Renamed `pgrun` command to `polter` for better branding
- **Breaking**: Unified temp directory usage across platforms with `POLTERGEIST_STATE_DIR` support
- Enhanced CI pipeline with multi-platform testing matrix
- Cross-platform path separator handling
- Windows drive letter root directory detection
- Process parameter naming conflicts in ProcessManager
- Windows-specific test compatibility issues

## [1.0.0] - 2025-08-03

- Dedicated CHANGELOG.md file for improved release tracking
- Updated dependencies: winston 3.17.0, zod 4.0.14, tsx 4.20.3
- Consolidated README documentation with improved organization
- Official stable release marking production readiness
- Complete test suite validation (318 tests passing)

## [1.0.0-beta.1] - 2025-08-03

- Mac app state file parsing for hyphenated project names
- Staleness threshold consistency (5 minutes across CLI and Mac app)
- CI pipeline test execution order
- Replaced custom glob matcher with picomatch library
- Removed legacy status format support
- Improved codebase maintainability (-76 lines)
- picomatch dependency for robust pattern matching

## [1.0.0-beta.0] - 2025-08-02

- Initial beta release
- Universal target system for multiple build types
- Smart execution wrapper (polter) for fresh builds
- Intelligent build prioritization and queue management
- Focus pattern detection and configuration
- Native notifications with concurrent build protection
- Advanced state management and process tracking
- Cross-platform support (macOS, Linux, Windows)
- macOS companion app for status bar monitoring
