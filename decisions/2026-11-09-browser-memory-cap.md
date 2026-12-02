---
title: Each browser has a memory cap and is closed past it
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

The Mac has 16 GB. One explore Chrome grew to 18 GB (11-09). The driver's heap also grew: Playwright keeps every Request until 10,000 exist.

## Options

On 11-05 a heap cap was rejected: a crash loses a live session. On 11-09 that was reversed for the browser only, after the 18 GB incident (owner: the growth is the bug to fix).

## Choice

The driver keeps 1,000 Requests and collects garbage only when no command runs. Each browser has a cap: past a share of it the guard warns once; past the cap, or past half of it under critical OS pressure, it records the pages' URLs and closes the browser. Waiting browsers stay open (owner: long polling is worth the cost). Under pressure the desk logs the top holders each minute.

## When to switch

Not recorded.
