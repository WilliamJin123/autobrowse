---
title: "Success metrics computed from each source's own ledger"
status: current
date: 2026-10-09
area: Observability
replaces: []
replaced_by: []
covers: [src/runs/success.ts]
verified: b16131a
sources: [designs/2026-10-09-success-tracking.md]
---
## Problem

Success rate and every failed try were unknown. History was the point, but the caps ledger dropped calls after 14 days.

## Options

- Shared event table: rejected; each writer already had its own file.

## Choice

One ledger per source (explore runs, site calls, agent steps, model calls); the report joins them. Monthly files, no pruning. Target misses (a locator timing out on a target the page just showed) count per act as the health metric. CLI only; no UI, no alerts.

## When to switch

Not recorded.
