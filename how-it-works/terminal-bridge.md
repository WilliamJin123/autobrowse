---
title: "Terminal bridge: tmux attach in a pty per panel, the strip over one tmux control client"
covers: [src/browser/live-term.ts, assets/live-view/viewer.html]
verified: 849b353
---
## In one line

An open terminal panel gets its own `tmux attach` in a pty, sent as bytes to xterm in the viewer. The 2-line strip of a closed panel comes from `capture-pane` each second, sent over one read-only tmux control client.

## The pattern

A terminal multiplexer as the session owner, with two kinds of client: a full client for each person who looks (a pty, like a Terminal tab), and a control-mode client for a program that reads state (tmux `-C`: commands in on stdin, `%begin`/`%end` replies out). Reference: [tmux control mode](https://github.com/tmux/tmux/wiki/Control-Mode).

## How it works here

1. **Session.** `autobrowse task` runs Claude Code in a tmux session; the live view server gets `{tmux, name}` through `liveTerms().set`.
2. **Panel.** The viewer opens `/term`, sends its first `size`, and the server spawns `tmux -u attach-session -t =<name>` in node-pty with that size. Pty bytes go out as binary frames; keys come back as `in`. Over 1 MB unsent: the pty pauses until the socket drains to a quarter.
3. **Render.** xterm 6 with the DOM renderer, `scrollback: 0`. The wheel goes to tmux copy mode, not to Claude's input. WebGL was measured and not faster in WebKit ([card](../decisions/2026-12-04-terminal-bridge.md)).
4. **Strip client.** When the first viewer looks, `polling()` starts `tmux -C attach-session -t =<name> -f no-output,ignore-size,read-only`. no-output: tmux does not copy pane bytes to it. ignore-size: it never changes the window size. read-only: it cannot send keys.
5. **Strip capture.** Each second, `capture-pane -p -t =<name>:` goes down the client's stdin. tmux answers in a `%begin <time> <n> 1` … `%end <time> <n> 1` block. Flag 0 blocks answer the attach and are skipped. `stripLines` keeps Claude's last 2 lines above the input box.
6. **End.** `%exit` (the session went), the client's exit or 5 s with no reply drops the client. That tick and the rest of that look use `execFile tmux capture-pane`. A null result there marks the terminal ended.
7. **Close.** The last viewer gone, `set()` to another session, or `close()`: the client's stdin ends and the process is killed.

## Edge cases

- **A session name with spaces or quotes.** The control client returns no answer; `execFile` passes the name as one argv.
- **Tests with a fake `capture`.** No control client unless the test passes `control`.
- **The client counts as attached.** `session_attached` reads 1 more while a viewer looks. Nothing in autobrowse reads it (checked 12-04).
- **`TMUX` set in the server's env.** `ptyEnv` drops it for both clients; a nested attach would refuse.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Hub terminal: tmux attach in a pty per panel, xterm DOM renderer, strip over one tmux control client](../decisions/2026-12-04-terminal-bridge.md)
<!-- /used-by -->
