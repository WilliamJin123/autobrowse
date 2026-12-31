---
title: "Live hub protocol: sessions to hub to viewer pane to overlay, over a Unix socket and postMessage"
covers: [src/browser/live-hub.ts, src/browser/live-view.ts, assets/live-view/hub.html]
verified: 259e14c7
---
## In one line

Each session dials one hub app per Mac over a Unix socket (JSON lines) and owns its own viewer server. The hub shows each viewer as an iframe pane; the overlay is an iframe inside that viewer. The hub never drives a page.

## The pattern

Hub-and-spoke over local IPC: a long-lived desktop process that sessions register with, a versioned hello handshake, and replay of last-known state on reconnect (state snapshot, not an event log). The UI composes per-session views as iframes, talking by `postMessage`. Reference: [Node net IPC](https://nodejs.org/api/net.html#ipc-support).

## How it works here

1. **Socket.** `~/Library/Caches/autobrowse/live/hub-1.sock`; the version is in the name, so an older hub never serves a newer session. The folder is made 0700 and checked for owner and mode; else no hub. Path cap 103 bytes (`sockaddr_un`).
2. **Hello.** The session connects; the hub's first line must be `hello {v, pid, build, on, attended}` within 2 s. A line over 1 MB drops the link.
3. **Session → hub.** `add` (id, site, kind, job, topic: `AUTOBROWSE_TOPIC`, the host agent's repo, for the hub's topic filter), then `url`, `state`, `attention`/`calm` (a person is needed), `clip`, `pick`, `moved`. `url` is the viewer's `http://127.0.0.1:<port>/?k=<token>` ([screencast](cdp-screencast.md)). `html` is stripped: the hub draws its own text.
4. **Hub → session.** `visible` (the pane shows or hides, drives the screencast), `watch`, `picked`, `opened`, `later`, `pause`, `pace`, `tab`, `back`.
5. **Reconnect.** The last `url`, `state`, `attention` and `moved` are kept and replayed after `add`, so a restarted hub shows each session as it was.
6. **Start.** A live view starts one when it opens, as does an `attention` with no hub (detached; it outlives the session); neither after a person quit the hub. A lazy run (worker, jobs) waits instead, unless its hub mode is `start`: `fs.watch` on the folder plus a 30 s backstop poll, then dials every 200 ms for 15 s. A hub from an older build is renewed at most every 10 min; one in use only offers Update.
7. **Panes.** `hub.html` makes one `<iframe>` per pane on a session's viewer and talks to it by `postMessage({hub: ...})` (`embed`, `focus`, `clip`, `term`, `keys`). The viewer answers `parent.postMessage({ab: ...})`. Hub ↔ Rust app: `webkit.messageHandlers.ipc`.
8. **Overlay in live mode** (the default, `headedView: "live"`). The session sends `ov-html`; the viewer loads it into `<iframe id="ov">` over the canvas, sized and scaled to the page, then answers `overlay-ready` and gets queued `ov-js`. The panel posts `rect` (its hit box) and `key`; the iframe takes the pointer only inside `rect` (and the code popup's `pop`). See [click-through overlay](click-through-overlay.md) for the window mode.

## Edge cases

- **Not macOS, or tests.** `joinHub` returns null; the session runs with no hub.
- **Viewer joins late.** It gets the last frame and the last `visible`; the overlay redraws whole on `reloaded`.
- **Pane closed.** Ends the pane (`url: null`), never the session's row.
- **Hub dies.** Listeners get `exit`; a lazy run watches for the next hub.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Live view: headless Chrome via CDP screencast into a native viewer](../decisions/2026-11-25-live-view-headless-stream.md)
- [Single hub process per Mac over a Unix socket, tear-off windows](../decisions/2026-11-28-live-view-hub.md)
- [Click-through overlay: a native panel glued above Chrome's viewport, out of the page](click-through-overlay.md) (note)
<!-- /used-by -->
