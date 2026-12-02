---
title: "Read cache (TTL/LRU), request coalescing, circuit breakers on API legs"
status: current
date: 2026-11-12
area: Run and change
replaces: []
replaced_by: []
covers: [src/sites/call-cache.ts, src/sites/breaker.ts]
verified: 94107fd
sources: [designs/2026-11-12-call-cache-and-breaker.md, WA-1336]
---
## Problem

Identical GETs repeated (one dead Meta post read 185 times in a month), spending caps and tokens. A failing API kept taking calls.

## Options

- Cache: TTL + LRU over LFU; staleness decides correctness, size only caps memory.
- Breakers: own over cockatiel/opossum; the facade picks the leg before the call and returns the exact reopen time.
- Storage: local now; C, Postgres for cross-process state once on a server (owner).

## Choice

Same-account reads hit a [read cache](../how-it-works/read-cache.md) for a short TTL, spending no cap, pace or token. Negative caching of lasting refusals; request coalescing: in-flight duplicates share one call ([request coalescing](../how-it-works/request-coalescing.md)). A [circuit breaker](../how-it-works/circuit-breaker.md) per token and route opens after consecutive faults, open time doubles per reopen; open sends a GET to the browser leg. Response bodies to hourly gzip on the desk, then S3.

## When to switch

On a server: shared state moves to Postgres (C).
