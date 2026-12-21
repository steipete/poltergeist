# Testing the macOS monitor

From `apps/mac`, run `./scripts/test.sh` for a quick syntax check. It parses Swift files and checks for Swift Testing declarations. Use the PoltergeistTests scheme to execute the tests.

```sh
xcodebuild test -project Poltergeist.xcodeproj -scheme PoltergeistTests \
  -destination 'platform=macOS,arch=arm64' -parallel-testing-enabled NO
```

[CI](../../../.github/workflows/ci.yml) builds the test host, verifies its signature and runs the tests on Apple Silicon. A failed run includes an Xcode result bundle.

Use temporary directories for state files and fixed dates for heartbeat and history tests. When checking notifications, inspect their generated content without sending a system notification. See the [monitor guide](../README.md#code-quality-tools) for the pinned lint tools.
