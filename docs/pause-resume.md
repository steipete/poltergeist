# Pause and resume automatic builds

Pause a project before making a batch of changes. Builds already running can finish. You can still request a manual build.

```sh
poltergeist pause
poltergeist build app
poltergeist resume
```

In the [panel](panel.md), press `p` to pause and `r` to resume. When builds are active, `r` refreshes the panel.

The pause flag belongs to the project and survives daemon restarts. The daemon reads it at startup and checks for changes every two seconds. While paused, it cancels pending debounce timers and collects changed files for each target. Resuming triggers one build per target with pending changes.
