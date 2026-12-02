---
title: One browser per profile, found by Chrome's own lock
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

A Chrome profile opens in one browser only. Orphan browsers, idle explore sessions and held sessions piled up with no list and no stop.

## Options

Not recorded.

## Choice

The live pid in a profile's `SingletonLock` decides who holds it. A lock from another host, or a live pid that is not Chrome, does not count. `browsers` lists every session from its `explore-<port>.json` beside the token file; that file's mtime is the last command, so idle time needs no other state. A held session never idle-closes. `browsers stop` keeps the journal unless told to forget.

## When to switch

Not recorded.
