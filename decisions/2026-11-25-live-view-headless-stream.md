---
title: "Live view: headless Chrome via CDP screencast into a native viewer"
status: current
date: 2026-11-25
area: Live view
replaces: [2026-11-25-headed-window-focus-guard]
replaced_by: []
covers: [src/browser/live-view.ts, assets/live-view/viewer.html]
verified: 259e14c7
sources: [designs/2026-11-25-live-view.md, WA-1449]
---
## Problem

The person must watch and take over a run, and Chrome must never take focus. Headed steals focus (guard proof failed); headless has no window.

## Options

Viewer shell:
- A. An `overlay-host` mode (now `hub`), AppKit + wry: picked.
- B. Swift + WKWebView: Mac only, second toolchain.
- C. egui/iced: rewrites the overlay panel.
- D. Tauri (tao activates on launch) or Electron (~100 MB).
- E. DevTools screencast or Steel's viewer: browser page (ruled out), no overlay.

Frames: Playwright `page.screencast` rejected (one per page, shared with trace and film); raw CDP is per session.

## Choice

Chrome headless; session serves the viewer on 127.0.0.1 with a per-session token. Frames ([CDP screencast](../how-it-works/cdp-screencast.md)): `Page.startScreencast` JPEG on its own CDP session, only tabs a view shows, only while visible. Input via Playwright mouse/keyboard. Overlay in an iframe over the stream ([hub protocol](../how-it-works/live-hub-protocol.md) step 8). What headless can't paint (selects, dialogs) the viewer draws, a file chooser opens the Mac panel; else "open in a window" (⌘⇧O). Non-CDP engines use `page.screencast`. Default `headedView: live` since 11-26.

## When to switch

Windows and Linux keep headed until each has a viewer shell.
