---
title: Success rates are read from each source's own ledger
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

How often autobrowse reaches what it was asked for, and every try that did not, was not known. History was the point, but the caps ledger dropped calls after 14 days.

## Options

A shared event table was rejected: each writer already had its own file.

## Choice

One ledger per source (explore runs, site calls, agent steps, model calls); the report joins them. Monthly files, no pruning. A target miss (a locator that timed out on a target the page just showed) is counted per act as the digest's health. CLI only; no UI and no alerts.

## When to switch

Not recorded.
