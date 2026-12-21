# Debug panel input in a terminal

The panel requires a TTY. In iTerm or another interactive terminal, start the panel from the project root.

```sh
pnpm exec tsx src/cli.ts panel
```

Try the arrow keys, press `r` to refresh and `q` to quit. If a key has no effect, repeat the session with `POLTERGEIST_INPUT_DEBUG=1`. The panel appends raw bytes and decoded input to `/tmp/poltergeist-panel-input.log`. Avoid typing or pasting sensitive text while logging.

When driving the panel from tmux, send keystrokes to its pane. Sending a shell command with Enter can add a carriage return that the panel interprets separately. See the [keybindings](panel.md#keybindings) for the available actions.
