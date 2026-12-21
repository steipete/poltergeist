# Poltergeist

<p align="center">
  <img src="assets/poltergeist-logo.png" alt="Poltergeist logo" width="180">
</p>

[![CI](https://img.shields.io/github/actions/workflow/status/steipete/poltergeist/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/steipete/poltergeist/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@steipete/poltergeist?style=flat-square)](https://www.npmjs.com/package/@steipete/poltergeist)
[![Node](https://img.shields.io/node/v/@steipete/poltergeist?style=flat-square)](https://nodejs.org/)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows-blue?style=flat-square)](https://github.com/steipete/poltergeist/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/steipete/poltergeist?style=flat-square)](LICENSE)
[![Homebrew](https://img.shields.io/badge/homebrew-steipete%2Ftap-orange?style=flat-square)](https://github.com/steipete/homebrew-tap)

Poltergeist watches files with Watchman, rebuilds affected targets and records each result. Run `poltergeist haunt` to start the project daemon. Use `polter` to check build status before launching an executable.

## Install

### Homebrew

The macOS 13+ formula includes standalone binaries and installs Watchman as a dependency.

```sh
brew install steipete/tap/poltergeist
```

### npm

On macOS, Linux or Windows, use Node.js 24 or newer.

```sh
npm install --global @steipete/poltergeist
```

The npm package also requires [Watchman](https://facebook.github.io/watchman/):

- macOS: `brew install watchman`
- Linux: follow the [Watchman install guide](https://facebook.github.io/watchman/docs/install#linux)
- Windows: use the [Watchman Windows instructions](https://facebook.github.io/watchman/docs/install#windows)

Check both tools before continuing.

```sh
poltergeist --version
watchman --version
```

## Quick start

Run `poltergeist init --auto` from the project root. It recognizes Swift, Node.js, Rust, Python, CMake, Make and Go projects. Review each build command, watch pattern and output path in `poltergeist.config.json` before running the daemon.

```sh
poltergeist list
poltergeist haunt
poltergeist status
```

For a target named `app`, run `polter app` to launch the executable or `poltergeist build app` to build it manually. Use `poltergeist stop` to stop watching.

The [CLI guide](docs/cli.md) covers configuration, hot reload and JSON output. The [examples](examples/README.md) include app bundles, libraries, frameworks, test suites, containers, npm scripts and CMake projects.

## Status and control

| Command | Purpose |
| --- | --- |
| `poltergeist status` | Show daemon and build state |
| `poltergeist logs [target]` | Read or follow build logs |
| `poltergeist wait [target]` | Wait for an active build |
| `poltergeist build [target]` | Trigger a build manually |
| `poltergeist pause` / `resume` | Suspend or resume automatic builds |
| `poltergeist panel` | Open the interactive terminal dashboard |

The [panel guide](docs/panel.md) covers its target list, log views, git summaries, status scripts, and keybindings. Pause behavior is documented in [pause and resume controls](docs/pause-resume.md).

A signed menu bar companion for macOS 15 or newer is attached to the [latest GitHub release](https://github.com/steipete/poltergeist/releases/latest). See the [macOS app guide](apps/mac/README.md) for state discovery and setup.

## Hot reload

Run `polter app --watch` to restart a running executable after successful builds. To have the daemon manage restarts, configure [autoRun](docs/cli.md#hot-reload).

## Development

CLI development requires Node.js 24 or newer and pnpm 11. Follow [CONTRIBUTING.md](CONTRIBUTING.md) for the build, tests and repository layout.

## Community and credits

Read [the story behind Poltergeist](https://steipete.me/posts/2025/poltergeist-ghost-keeps-builds-fresh), and use [GitHub Issues](https://github.com/steipete/poltergeist/issues) for bugs, questions, and ideas.

Maintained by [Peter Steinberger](https://github.com/steipete).

## License

[MIT](LICENSE).
