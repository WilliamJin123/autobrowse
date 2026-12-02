---
title: Reads are kept briefly in memory; API legs have their own breakers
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

The same GET ran again and again (one dead Meta post was read 185 times in a month), spending caps and tokens. A failing API kept taking calls.

## Options

TTL plus LRU over LFU: staleness decides correctness, size only caps memory. Breakers of our own over cockatiel or opossum: the facade picks the leg before the call and returns the exact reopen time. Storage: local now; option C, Postgres for what two processes share, once autobrowse runs on a server (owner).

## Choice

A read by the same account answers from memory for a short TTL and spends no cap, pace or token; lasting refusals are kept too, and identical calls in flight share one. A breaker opens a key after faults in a row and doubles its open time per reopen; an open breaker sends the call to the browser leg. Answer bodies go to hourly gzip files on the desk, then S3.

## When to switch

When autobrowse runs on a server: the shared parts move to Postgres (option C).
