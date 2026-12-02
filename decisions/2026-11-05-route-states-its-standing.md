---
title: "Route standing as code (final | waits), enforced by a test"
status: current
date: 2026-11-05
area: Browser
replaces: []
replaced_by: []
covers: [src/sites/standing.ts, src/sites/blockers.ts]
verified: b16131a
sources: [designs/2026-11-05-path-standing.md, WA-1104, WA-1109, WA-1110]
---
## Problem

Nothing recorded whether a route's browser leg is permanent or a stand-in until an API exists. The call ledger shows which leg ran, not why.

## Options

- A. Standing in code, read by a report and a test: picked.
- B. Markdown/YAML table: drifts.
- C. Sidecar service or DB: overkill for fixed facts.
- D. Call ledger only: no why, no blocker.

## Choice

Browser-only routes declare `final` (no API at any tier, ever; cost or partner programs don't count, owner 11-05) or `waits` (named blocker with task, date, grants). Dual-leg standing is derived from grants and tokens held. Vendor scraper APIs aren't APIs. The test fails on a `final` naming a gate, a `waits` with no blocker, or an orphan blocker. `autobrowse site paths` reports settled, waiting, drift.

## When to switch

Not recorded. A cleared blocker is deleted from `blockers.ts`; the test names routes to move.
