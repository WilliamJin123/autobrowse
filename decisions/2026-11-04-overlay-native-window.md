---
title: "Agent overlay as a native OS window from one Rust/wry host"
status: current
date: 2026-11-04
area: Live view
replaces: [2026-10-27-overlay-in-page]
replaced_by: []
covers: [native/overlay/src/main.rs, native/overlay/src/mac.rs, src/explore/overlay-host.ts]
verified: f0915aa
sources: [designs/2026-11-04-overlay-out-of-page.md, WA-1042, 56e770d]
---
## Problem

The in-page layer was a DOM node the page could see, and needed inert/aim rules so agent presses landed under it. Page can't tell a person's click from the agent's.

## Options

Where it draws:
- Hardened in-page or isolated world: still a node.
- Second Chrome window: takes focus.
- Extension side panel: Chrome 137 flags, changes the viewport.
- Electron: can't sit above one window, ~100 MB.
- CDP Overlay domain: one highlight, no labels.
- Native OS window above Chrome: picked.

How it's built (WA-1042):
- Swift + C# + C per OS: three codebases.
- Compile on first use: a compiler on every machine.
- One Rust host on wry, per-OS adapter, no tao: picked.

## Choice

One native window above Chrome ([click-through overlay](../how-it-works/click-through-overlay.md)); never in a CDP shot, never takes a CDP press, so inert/aim logic was deleted. `overlay-host` on wry for macOS, Windows, Linux X11. No tao: each adapter controls activation, so no focus steal. Windows stacks by z-order (up to 33 ms lag); Linux uses override-redirect. Same host later runs `live` and `hub`.

## When to switch

Not recorded. Wayland, or an OS where it can't stay above Chrome without focus.
