---
title: "Profile mutex via Chrome's SingletonLock; session registry from port files"
status: current
date: 2026-10-06
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/browsers.ts]
verified: 259e14c7
sources: [designs/2026-10-06-browser-lifecycle.md]
---
## Problem

A Chrome profile opens in one browser only. Orphaned browsers, idle explore sessions and held sessions piled up with no list and no stop.

## Options

- A: Chrome's own `SingletonLock` pid as the mutex, sessions listed from port files (picked): no second lock to drift from Chrome's.
- B: an own lock file per profile (flock): portable, but it can disagree with Chrome, which still refuses a second open.
- C: a session daemon that owns every browser: one list, but a process that must always run, and a crash loses the list.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

The live pid in the profile's `SingletonLock` ([PID lock file](../how-it-works/pid-lock-file.md)) is the lock holder; a lock from another host, or a live non-browser pid, doesn't count. Firefox and WebKit write no lock; the browser running on the folder holds it. `browsers` lists sessions from their `explore-<port>.json`; its mtime is the last command, so idle time needs no extra state. Held sessions never idle-close. `browsers stop` keeps the journal unless told to forget.

## When to switch

Not recorded.
