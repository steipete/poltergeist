# Poltergeist examples

From the repository root, build the CLI and inspect an example without starting a daemon.

```sh
pnpm run build
node dist/cli.js list --config examples/nodejs.poltergeist.config.json
```

Copy the configuration into your project as `poltergeist.config.json`. Review the commands, output paths and watch patterns before running `poltergeist haunt`. Relative paths resolve from the configuration directory.

| Project | Configuration |
| --- | --- |
| Node.js | [Node targets](nodejs.poltergeist.config.json) |
| CMake | [Executable](cmake-executable.poltergeist.config.json), [library](cmake-library.poltergeist.config.json), [multiple targets](cmake-multi-target.poltergeist.config.json) |
| C static library and tests | [Spine C](spine-c-compact.config.json) |
| Swift Package Manager | [Swift](swift-spm.poltergeist.config.json) |
| Rust | [Cargo](rust.poltergeist.config.json) |
| Python | [Python](python.poltergeist.config.json) |
| Containers | [Docker](docker-dev.poltergeist.config.json) |
| Mixed workspace | [Multiple languages](mixed-project.poltergeist.config.json) |

The [Go CLI](go-cli/README.md), [TypeScript](node-typescript/package.json), [C](c-hello/Makefile) and [CMake](cmake-library/CMakeLists.txt) directories contain small projects for testing detection and rebuilds. See the [CLI guide](../docs/cli.md) for setup and execution.
