---
title: "Single hub process per Mac over a Unix socket, tear-off windows"
status: current
date: 2026-11-28
area: Live view
replaces: []
replaced_by: []
covers: [src/browser/live-hub.ts, native/overlay/src/hub_mac.rs, assets/live-view/hub.html]
verified: 259e14c7
sources: [designs/2026-11-25-live-view.md, WA-1449, WA-1500]
---
## Problem

One viewer app per session: no overview, one Dock icon and toast per session, no single "needs you" list.

## Options

- A. App window per session: crash isolation, no overview.
- B. One hub, streams only visible panes: a crash hides all views; runs continue.
- C. B + tear-off windows that dock back: picked.
- D. Page on the worker's web UI: loses focus rules, toast, hotkeys.

## Choice

`overlay-host hub`, one per Mac user, Unix socket `hub-1.sock` in a 0700 cache folder ([protocol](../how-it-works/live-hub-protocol.md)), singleton lock file. Started by `autobrowse hub` or the first session that needs a viewer (after a person quits it, not by sessions until reopened); quits after 30 s idle (no sessions, or only unwatched lazy rows), not while a person-opened window shows or `host.json` is fresh and paused (12-02, [feeds](2026-12-02-hub-shows-local-feeds.md)). Session owns Chrome, live-view server and agent; hub owns list, layout, windows, toast, hotkeys, never drives a page. Lazy streaming: frames only for an open pane.

## When to switch

Not recorded. A remote viewer needs a transport other than a local socket.
