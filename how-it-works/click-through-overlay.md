---
title: "Click-through overlay: a native panel glued above Chrome's viewport, out of the page"
covers: [native/overlay/src/core.rs, native/overlay/src/mac.rs, src/explore/overlay-host.ts]
verified: 259e14c7
---
## In one line

Window mode: a Rust process (wry) draws the overlay in its own transparent window, kept above Chrome's viewport at 30 Hz, click-through except over the panel and its code popup. CDP screenshots and input never see it. The default live view uses an iframe instead.

## The pattern

Click-through overlay window: a borderless, transparent, non-activating window stacked right above a target window. Hit-testing is dynamic: the window ignores the mouse except over its own controls. Window tracking: poll the target's frame and restack on change. References: [Apple, NSPanel](https://developer.apple.com/documentation/appkit/nspanel), [wry](https://github.com/tauri-apps/wry).

## How it works here

0. **Which path.** `isLive()` in `src/browser/session.ts`: headed Chrome with `headedView: "live"` (the default) runs headless in the live view, and the overlay is an iframe over the stream ([live hub protocol](live-hub-protocol.md) step 8). This note's window runs for `HEADED_VIEW=window`, `--window`, a film, a recording or a non-Mac host.
1. **Process.** `nativeHost()` in `src/explore/overlay-host.ts` spawns `overlay-host`, one per session. It talks JSON lines on stdin/stdout. No `ready` within 15 s (`READY_MS`): no overlay, with the reason. Linux forces `GDK_BACKEND=x11`.
2. **Binary.** A prebuilt binary per platform in `assets/overlay/bin/<platform>-<arch>/` ([native binaries](../decisions/2026-11-04-native-binaries-in-package.md)). A checkout with none builds it with cargo, writes to a per-pid temp file, then renames.
3. **Protocol** (`core.rs`):
   - in: `html`, `js`, `target {pid, x, y, w, h}` (Chrome's pid and CDP window bounds), `view` (outer and inner size, dpr), `hide`, `show`, `tray`;
   - out: `ready`, `found`, `lost`, `moved`, `js` (the panel's `postMessage`), `overlay` (macOS menu bar);
   - the panel's own posts set the hit boxes (`rect`, `pop`) and take or give back key focus (`key`).
4. **Tick.** A thread posts a tick every 16.7 ms, with a flag so ticks never pile up. Each tick runs `pointer()`; every second tick runs `follow()` (30 Hz).
5. **Follow.**
   - `find()`: Chrome's pid's top-level window within 40 units of the CDP bounds; macOS reads `CGWindowList`.
   - `frame()` gone: emit `lost` and hide. A new size: emit `moved`.
   - `place()`: the window less its toolbar and side pane, from the `view` sizes and the zoom (`dpr / backing`).
   - `order()`: restack directly above Chrome's window, so other apps cover both.
6. **Pointer.** Cursor inside a hit box (+6 px): take clicks; else `ignore(true)`, so clicks fall to Chrome. A held button keeps the current state, so a drag is not cut. A press outside closes the code popup, even a tap between ticks.
7. **Focus.** macOS: an `NSPanel` with `NonactivatingPanel`, Accessory policy (no Dock icon). It becomes key only while the note box has focus, and never main, so Chrome keeps focus. Windows: `SetWindowPos` stacking. Linux: an override-redirect GTK popup that the window manager never focuses.

## Edge cases

- **Stacking lag.** Windows restacks by z-order on the tick, so a raise of another app can show the overlay above it for up to 33 ms.
- **Wayland.** A window cannot be placed or stacked there, so Linux runs X11 only.
- **Zoom and side panes.** Insets come from the size gap. A gap of 16 px or less is a frame on both sides; a wider gap is a side pane, assumed frameless. A pane with a frame is off by the border.
- **Orphan.** The parent pid becomes 1 when the session dies without closing stdin: the host exits on the next tick. EOF on stdin also ends it; a write to a closed stdout is ignored.
- **Old binary.** A mode it lacks exits 2 and never answers `ready`.
- **Desktop session.** With no Chrome window, `float()` puts the panel above every app (macOS level 25).

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Agent overlay as a native OS window from one Rust/wry host](../decisions/2026-11-04-overlay-native-window.md)
- [Live hub protocol: sessions to hub to viewer pane to overlay, over a Unix socket and postMessage](live-hub-protocol.md) (note)
<!-- /used-by -->
