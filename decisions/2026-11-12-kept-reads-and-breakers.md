---
title: "TTL/LRU read cache, request coalescing, per-leg circuit breakers"
status: current
date: 2026-11-12
area: Run and change
replaces: []
replaced_by: []
covers: [src/sites/call-cache.ts, src/sites/breaker.ts]
verified: b16131a
sources: [designs/2026-11-12-call-cache-and-breaker.md, WA-1336]
---
## Problem

Identical GETs repeated (one dead Meta post read 185 times in a month), spending caps and tokens. A failing API kept taking calls.

## Options

- Cache: TTL + LRU over LFU; staleness decides correctness, size only caps memory.
- Breakers: own over cockatiel/opossum; the facade picks the leg before the call and returns the exact reopen time.
- Storage: local now; C, Postgres for cross-process state once on a server (owner).

## Choice

Same-account reads hit memory for a short TTL, spending no cap, pace or token. Lasting refusals cached too; in-flight duplicates coalesce. Breaker opens after consecutive faults, open time doubles per reopen; open routes to the browser leg. Response bodies to hourly gzip on the desk, then S3.

## When to switch

On a server: shared state moves to Postgres (C).
