---
title: Overlay in a native window from one Rust host
status: current
date: 2026-11-04
area: Live view
replaces: [2026-10-27-overlay-in-page]
replaced_by: []
covers: [native/overlay/src/main.rs, native/overlay/src/mac.rs, src/explore/overlay-host.ts]
verified: b16131a
sources: [designs/2026-11-04-overlay-out-of-page.md, WA-1042, 56e770d]
---
## Problem

The in-page layer was a node the page could see, and it needed inert and aim rules so the agent's presses still landed under it. A person's click and the agent's click look the same to the page.

## Options

Where the panel and boxes draw:

- Hardened in the page, or in an isolated world: still a node.
- A second Chrome window: takes focus.
- An extension side panel: Chrome 137 flags, changes the viewport.
- Electron: cannot sit above one window, about 100 MB.
- DevTools Overlay domain for boxes: one highlight, no labels.
- One native OS window above Chrome's window (picked).

How the host is built (WA-1042, same day):

- A Swift, C# and C helper per OS: three codebases.
- A helper compiled on first use: a compiler on every machine.
- One Rust host on wry, a small adapter per OS, no tao (picked).

## Choice

Panel and boxes in one native window above Chrome. An OS window is never in a CDP shot and never takes a CDP press, so the inert and aim logic was deleted. One Rust host, `overlay-host`, on wry for macOS, Windows and Linux X11. No tao: each OS adapter controls activation itself, so the window never takes focus. Windows stacks by z-order (up to 33 ms behind a raised Chrome); Linux uses an override-redirect popup. Wayland is out.

The same host later runs the live view (`overlay-host live`, `overlay-host hub`).

## When to switch

Not recorded. Wayland support, or an OS where the window cannot stay above Chrome without focus, would reopen it.
