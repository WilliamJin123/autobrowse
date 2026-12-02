---
title: "Profile mutex via Chrome's SingletonLock; session registry from port files"
status: current
date: 2026-10-06
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/browsers.ts]
verified: b16131a
sources: [designs/2026-10-06-browser-lifecycle.md]
---
## Problem

A Chrome profile opens in one browser only. Orphaned browsers, idle explore sessions and held sessions piled up with no list and no stop.

## Options

Not recorded.

## Choice

The live pid in the profile's `SingletonLock` ([PID lock file](../how-it-works/pid-lock-file.md)) is the lock holder; a lock from another host, or a live non-Chrome pid, doesn't count. `browsers` lists sessions from their `explore-<port>.json`; its mtime is the last command, so idle time needs no extra state. Held sessions never idle-close. `browsers stop` keeps the journal unless told to forget.

## When to switch

Not recorded.
