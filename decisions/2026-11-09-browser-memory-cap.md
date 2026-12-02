---
title: "Per-browser memory cap with kill; bounded Playwright request buffer"
status: current
date: 2026-11-09
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/memory-guard.ts, src/browser/driver-memory.ts]
verified: b16131a
sources: [designs/2026-11-05-driver-memory.md, WA-1118]
---
## Problem

16 GB Mac; one explore Chrome hit 18 GB (11-09). Playwright keeps every Request up to 10,000, so the driver heap grew too.

## Options

11-05: heap cap rejected (a crash loses a live session). 11-09: reversed for the browser only after the 18 GB incident (owner: the growth is the bug).

## Choice

Driver keeps 1,000 Requests and GCs only between commands. Per-browser memory watchdog: warn once past a share; past the cap, or half of it under critical OS pressure, record page URLs and close. Waiting browsers stay open (owner: long polling is worth it). Under pressure the desk logs top holders each minute.

## When to switch

Not recorded.
