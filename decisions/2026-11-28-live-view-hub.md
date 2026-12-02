---
title: One hub app per Mac, with tear-off windows
status: current
date: 2026-11-28
area: Live view
replaces: []
replaced_by: []
covers: [src/browser/live-hub.ts, native/overlay/src/hub_mac.rs, assets/live-view/hub.html]
verified: d82cf36
sources: [designs/2026-11-25-live-view.md, WA-1449, WA-1500]
---
## Problem

With one viewer app per session there is no overview, one Dock icon and one toast per session, and no one place that shows which run needs the person.

## Options

Priorities: one place for "needs you"; never take focus; no cost while nobody watches; a viewer crash never stops a run.

- A. One app window per session (until 11-28): a crash hides one session; no overview.
- B. One hub: a list of every session, streams only what is on screen. A hub crash hides every view; runs go on.
- C. B plus tear-off windows that dock back (picked).
- D. A page on the worker's web UI: loses the focus rules, the toast and the hotkeys.

## Choice

C. `overlay-host hub`, one per Mac user, on a Unix socket in the cache folder (mode 0700), versioned in its name (`hub-1.sock`). A lock file keeps it single. The first session that needs a viewer starts it; it quits 30 s after the last session leaves (12-02: not while a fresh `host.json` says paused, [feeds](2026-12-02-hub-shows-local-feeds.md)). The session owns its Chrome, its live-view server and its agent; the hub owns the list, the layout, the windows, the toast and the hotkeys, and never drives a page.

Headless runs join lazily: a run streams only when a person opens its pane (12-01: a hidden hub sends no frames).

## When to switch

Not recorded. A remote viewer (another machine) would need a socket other than a local Unix socket.
