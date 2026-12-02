---
title: Each route states why its browser leg stays, in code, held by a test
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

The repo could not say, for each route, whether the browser is the best way there will ever be or only a stand-in until an API arrives. A person kept that in their head and the call ledger did not hold it.

## Options

A. Each route states its standing in code, with a report and a test reading it (picked). B. A markdown or YAML table: drifts the day a route changes. C. A sidecar service or database: nothing to run, the facts are fixed statements. D. Read only the call ledger: it shows which leg ran, not why or what is awaited.

## Choice

Priorities: cannot drift, costs a person nothing to keep, answers "what do we wait on" in a few lines. A browser-only route states `final` or `waits`. `final` means no API at any tier has the call, or we can never hold it; never a review, a price or a partner program, however far off (the owner, 2026-11-05: cost is no reason). `waits` names a blocker the site lists, with its task, date and grants. Standing for a route with both legs is derived from grants held and token held, never stated twice. A vendor's scraper API is not an API here. A test fails when a `final` reason names a gate, a `waits` names no blocker, or a blocker holds no route. `autobrowse site paths` reports settled, waiting and drift; the ledger row carries `via` and `template`.

## When to switch

Not recorded. A cleared blocker is deleted from `blockers.ts` and the test names each route to move.
