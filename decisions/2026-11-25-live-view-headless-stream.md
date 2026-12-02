---
title: Live view - headless Chrome streamed into a native viewer
status: current
date: 2026-11-25
area: Live view
replaces: [2026-11-25-headed-window-focus-guard]
replaced_by: []
covers: [src/browser/live-view.ts, assets/live-view/viewer.html]
verified: b16131a
sources: [designs/2026-11-25-live-view.md, WA-1449]
---
## Problem

The person must watch and take over a run, and Chrome must never take the front. A headed window steals focus (the guard proof failed); headless Chrome has no window to steal it.

## Options

What the viewer is built on. Priorities: never takes focus; one UI codebase with the overlay panel; cost to ship; speed.

- A. A second mode of the Rust overlay host (`overlay-host live`), an AppKit window plus a wry webview (picked).
- B. Swift and WKWebView: Mac only, a second toolchain; WA-1042 already left Swift.
- C. Native Rust UI (egui, iced): rewrites the overlay panel; two UIs.
- D. Tauri or Electron: tao activates the app on launch; Electron is about 100 MB.
- E. An existing viewer (DevTools screencast, Steel's viewer): a page in a browser, which the owner ruled out; neither holds the overlay.

Frame source: Playwright's `page.screencast` was rejected. It is one per page and shared with trace and film. Raw CDP is per session.

## Choice

A. Chrome runs headless. The session holds it over CDP and serves the viewer on 127.0.0.1 with a per-session token. Frames are `Page.startScreencast` JPEG on the live view's own CDP session, only for the shown tab, only while the viewer is on screen. Input goes back through Playwright's mouse and keyboard. The overlay panel draws in an iframe over the stream. What headless cannot paint (select popups, file chooser, dialogs) the viewer draws; the rest goes to "open in a window" (⌘⇧O). Engines with no CDP (Firefox, WebKit) use `page.screencast`.

Default `headedView` is `live` since 11-26. A film, `--window` and `record` keep Chrome's window.

## When to switch

The reversal of "no visible window" held only if the focus proof passed; it did. Windows and Linux keep the headed window until each has a viewer shell.
