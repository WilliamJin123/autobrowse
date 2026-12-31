---
title: "Hub terminal: tmux attach in a pty per panel, xterm DOM renderer, strip over one tmux control client"
status: current
date: 2026-12-04
area: Live view
replaces: []
replaced_by: []
covers: [src/browser/live-term.ts, assets/live-view/viewer.html]
verified: 259e14c7
sources: [designs/2026-12-01-agent-task.md, how-it-works/terminal-bridge.md]
---
## Problem

The owner (WA-1552, 12-04): the terminal transport must be "as performant as possible". Each watched session forked `tmux capture-pane` every second for its 2-line strip. The panel used the xterm DOM renderer with no measured basis.

## Options

Strip source:
- A. `execFile tmux capture-pane` each second: one process per session per second (the old way).
- B. One `tmux -C` client per watched session, `capture-pane` sent over its pipe each second: picked.
- C. B with `%output` as the change signal, capture only after output: tmux copies every pane byte to the client, and Node parses the stream again.
- D. `pipe-pane` to a file plus our own screen model: a second terminal emulator in Node.

Panel renderer (xterm 6.0.0; the canvas addon was removed in 6):
- a. DOM renderer: picked.
- b. `@xterm/addon-webgl` 0.19.0: measured, not faster.

Panel transport:
- i. `tmux attach` in a node-pty per open panel, bytes over the viewer's WebSocket: kept.
- ii. tmux control mode for the panel (iTerm's `-CC`): we would draw tmux's layout ourselves.

## Measured (12-04)

Capture, 200 in a row, a 200x60 pane: fork 5.9 ms wall and 0.76 ms Node CPU each, plus a tmux client process. Control client: 0.14 ms wall, 0.06 ms Node CPU.

Renderer: a real Claude stream (170 KB, 304 chunks, recorded at 120x40), played 3 times into a 200x70 terminal in headed Playwright WebKit (the hub is a WKWebView). One run per row. WebKit rounds its clock to 1 ms. Not tested: a stream recorded at a full Focus pane size.

| Run | Renderer | Frame p99 | Frames over 17.5 ms | Worst frame | JS in xterm's frames |
|---|---|---|---|---|---|
| One chunk per frame | DOM | 18 ms | 83 | 120 ms | 576 ms |
| One chunk per frame | WebGL | 20 ms | 112 | 133 ms | 900 ms |
| All chunks at once | DOM | 24 ms | 62 | 163 ms | 501 ms (7.5 s total) |
| All chunks at once | WebGL | 43 ms | 67 | 74 ms | 701 ms (8.1 s total) |

WebGL wins only the worst frame in a burst. It also adds a GL context per pane (WebKit caps them), a context-loss path, and a risk to the recorder's snapshot. So no WebGL.

## Choice

B + a + i ([terminal bridge](../how-it-works/terminal-bridge.md)). `termControl` attaches `tmux -C attach-session -f no-output,ignore-size,read-only`: no byte copy, no say in the window size, no keys. The strip sends `capture-pane -p` on the same 1 s timer. Replies are matched by the `%begin` flag (1 = ours, 0 = the attach). `%exit`, a dead client or 5 s with no reply drops the client; that tick and the rest of that look use `execFile`, which tells a gone session from a dead client. `polling()` opens the client when the first viewer looks and closes it with the last.

## When to switch

Many panes streaming at once drop frames in WebKit: measure WebGL again (xterm 7, WebGPU). tmux ever counts control clients in `window-size`: drop `ignore-size` trust and size-test again. A strip that must follow each redraw: option C.
