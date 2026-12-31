---
title: "CDP screencast: streams headless Chrome to the live view as JPEG frames"
covers: [src/browser/live-view.ts, assets/live-view/viewer.html]
verified: 259e14c7
---
## In one line

Headless Chrome pushes JPEG frames over the Chrome DevTools Protocol. The session sends them as binary WebSocket messages to a canvas in the viewer. The person's mouse and keys go back as Playwright input.

## The pattern

`Page.startScreencast` makes Chrome push a compressed frame each time the page paints. The client acks each frame with `Page.screencastFrameAck`. This is how DevTools' device mirror and most remote-browser viewers work. Reference: [CDP Page domain](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-startScreencast).

## How it works here

1. **One CDP session per tab.** `add()` in `src/browser/live-view.ts` opens `context.newCDPSession(page)` for each tab. It is the live view's own session, apart from Playwright's, so trace and film keep theirs.
2. **Server.** The session serves `viewer.html` and a WebSocket on `127.0.0.1:<random port>` with a 32-byte random token `k`. The hub's window (`overlay-host hub`, a wry webview) loads `http://127.0.0.1:<port>/?k=<token>`.
3. **Who watches.** The viewer sends `{t: "visible", on}` when its pane shows or hides (`document.hidden` plus the hub's on-screen flag). `stream()` lists the tab each visible view shows. Its frame size is the view in CSS px × `liveViewScale`, capped at a tile's device px. A tab two views show gets the larger size.
4. **Start a cast.** `startCast()` waits two animation frames (at most 300 ms, at most `BUSY_MS = 2 s` on a busy page). It sends one `Page.captureScreenshot` first, because a still page sends no screencast frame. Then `Page.startScreencast {format: "jpeg", quality: 75, maxWidth, maxHeight}`.
5. **Each frame.** `attachCdp()` acks each `Page.screencastFrame` at once, decodes the base64 to a Buffer and drops an off-size one (below). `frame()`:
   - keeps it as the tab's `lastFrame`, so a view that joins a still page sees it at once;
   - sends it to each view on that tab whose socket has under `BACKLOG = 2 MB` queued. A view further behind skips the frame.
6. **Draw.** `viewer.html` sets `binaryType = 'arraybuffer'`. `frame()` decodes one JPEG at a time in WASM (mozjpeg; WebKit never frees a Blob), then `createImageBitmap`. A frame that arrives during a decode replaces the one waiting, so only the newest is drawn. `draw()` fits it to a canvas of CSS size × `devicePixelRatio` (1× on a small hub pane). Never stretched: the aspect holds. A hub pane that grew (Grid to Focus) scales the last frame to the new width until new frames come. On a size change the old frame fades out over 150 ms (ease-out, 2 px blur).
7. **Input back.** Canvas mouse, wheel and key events map from screen px to page CSS px in `pos()`: minus the letterbox offset, divided by the zoom. Moves are sent once per animation frame. On the server, `onViewer()` puts each event in one serial queue: `page.mouse.move/down/up`, `page.mouse.wheel`, `page.keyboard`. These reach the page as trusted input.
8. **Resize.** A hub pane only caps its frames (`cap`); its page keeps its size. A window of its own sends `size` 150 ms after its last change. `resize()` runs in the one stream queue: stop every cast, resize every tab, send the new size, restart the casts.
9. **Stop.** When no visible view shows a tab, `stream()` sends `Page.stopScreencast`. A hidden hub sends no frames.

## Edge cases

- **Slow viewer.** Frames drop at two points: the server skips a socket past 2 MB, and the viewer keeps only the newest waiting frame. Lag never grows.
- **Another capture's surface (WA-1550).** A Playwright `page.screenshot` resizes the cast surface for a moment: device scale (explore's `shot`) gives frames at 2× (2560×1600 for a 1280×800 view); full page gives the whole page (3092×6000). The cast sends those frames, and a still page sends nothing after, so the bad frame stays. Measured 12-03 with Playwright alone, no override of ours. `castOk()` drops a frame whose `metadata.deviceWidth/Height` is not the view's size, or whose JPEG aspect is not its metadata's (a stale bitmap). It logs the first of each run of drops with the URL. 300 ms after the last drop, `offRepaint()` checks `Page.getLayoutMetrics`, takes one screenshot of the view and checks the metrics again. Off-size frames that keep their aspect for 3 s (`OFF_KEEP_MS`) are kept: a page resized on purpose.
- **One capture at a time (WA-1550, part 2).** Two captures of one page at once break it. A screenshot that overlaps a full-page shot comes back blank, the page's layout stays at the stretched size, and a few rounds on the renderer crashes (a 24736×48000 bitmap; scratchpad zoom/z7, 12-03). The live view's own repaint and first frame were such captures. So every capture of a page in this process runs through `src/browser/capture.ts`: `takeShot()` for Playwright shots, `cdpScreenshot()` for raw CDP, one at a time per page, in order. Guard: `scripts/capture-gate.grit` fails any other `.screenshot(` or `"Page.captureScreenshot"`. The live view watches the gate (`watchCaptures`): while another caller's capture runs it drops every cast frame, in size or not, since a capture can also draw blank frames at the right size. When it ends, the tab starts an off-size run (`offSince`), so frames hold for 300 ms and `offRepaint()` shoots the view through the gate. The size rules above stay for captures from another process, which the gate cannot see.
- **Settle (`OFF_SETTLE_MS`, 200 ms).** After an off-size run, the first in-size frames can be half done (the old scale, a black rest). In-size frames are dropped for 200 ms after the first one comes back.
- **Window drift (`offJudge`).** Off-size frames for 3 s while the page's layout viewport is the view's size mean our window grew wider than the override (bounds set after it). The tab is sized again once; if that does not take, the frames are kept as they are.
- **Busy page.** A JS loop blocks `Runtime.*` and layout calls but not screenshots or the cast (measured 12-01). `within(BUSY_MS)` stops any wait on them from holding the queue.
- **Size change in flight.** Casts stop before tabs resize. A capture in flight during the change would bring the old size back.
- **What headless cannot paint.** Select menus: a page script in an isolated world (`autobrowse-live`, unseen by the page's own scripts) reports them. The file chooser and JS dialogs: Playwright's `filechooser` and dialog events. The viewer draws its own menu and dialog; a file chooser opens the Mac's panel. The rest goes to "open in a window" (⌘⇧O).
- **Firefox and WebKit.** No CDP: `castFrames()` uses Playwright's `page.screencast` with the same JPEG frames and no page script.
- **Who may connect.** The `Host` header must be `127.0.0.1:<port>` (blocks DNS rebinding). The token is compared in constant time. A WebSocket upgrade must carry our own `Origin`, so a page in the person's own browser cannot connect.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Live view: headless Chrome via CDP screencast into a native viewer](../decisions/2026-11-25-live-view-headless-stream.md)
- [Live hub protocol: sessions to hub to viewer pane to overlay, over a Unix socket and postMessage](live-hub-protocol.md) (note)
<!-- /used-by -->
