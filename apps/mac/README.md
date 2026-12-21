# Poltergeist Monitor for macOS

The menu bar app shows active projects, recent builds, errors and build times. Install the signed app from the [latest release](https://github.com/steipete/poltergeist/releases/latest) on macOS 15 or newer. Start the CLI in a configured project with `poltergeist haunt`, then click the ghost in the menu bar and select a project.

## State discovery

The monitor reads files named `{projectName}-{projectHash}-{target}.state`. Each contains the process ID, heartbeat and most recent build result. Targets without application metadata, including test suites, can appear here too. The monitor accepts both `failure` and `failed` and shows either as a failed build.

The CLI defaults to `/tmp/poltergeist` on macOS. The monitor defaults to a `poltergeist` folder in its own temporary directory. If projects are missing, check the state directory shown in Settings. Set `POLTERGEIST_STATE_DIR` for the CLI to the same location before starting the daemon. To override both locations, give both processes the same private directory that the sandboxed app can access.

## Development

Use Xcode 27 and Swift 6. Open `apps/mac/Poltergeist.xcodeproj` and select the Poltergeist scheme. The project uses file system synchronized groups, so new Swift files in `Poltergeist/` appear automatically.

### Code quality tools

On Apple Silicon, install the same checksum-verified SwiftLint and swift-format versions as CI. Run these commands from the repository root.

```sh
bash scripts/install-linters.sh
export PATH="$PWD/apps/mac/.build/linters:$PATH"
cd apps/mac
./scripts/lint.sh
./scripts/format.sh --check
```

The versions and checksums live in [install-linters.sh](../../scripts/install-linters.sh). Running `./scripts/format.sh` without `--check` rewrites the app sources. Use the [Swift tests](PoltergeistTests/README.md) to verify changes.

## Release signing

The [release workflow](../../.github/workflows/release.yml) builds a universal app with the personal Developer ID Application identity, enables the hardened runtime, notarizes the bundle and staples its ticket. The verification script checks the deployment target of both slices, the bundle identifier, signer and Gatekeeper acceptance.

The workflow uses `MACOS_DEVELOPER_ID_P12` and `MACOS_DEVELOPER_ID_P12_PASSWORD` for the Developer ID certificate and private key. Notarization uses the App Store Connect credentials `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID` and `APPLE_API_PRIVATE_KEY`. See [verify-release.sh](scripts/verify-release.sh) for the exact identity and designated requirement.

Follow the [release checklist](../../docs/release.md) for artifact verification. The local `distribute.sh` template has a placeholder team ID and does not notarize the disk image.
