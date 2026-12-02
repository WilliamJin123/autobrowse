---
title: "Reader-writer lock per profile: parallel read tabs, exclusive writes"
status: current
date: 2026-11-10
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/browser/profile-pool.ts]
verified: b16131a
sources: [designs/2026-11-09-opencli-audit.md, WA-1294]
---
## Problem

One browser per profile, so independent reads on one account serialized.

## Options

- A. Reader-writer pool per profile in the runner: picked.
- B. Browser per read from a profile copy: forks session cookies, ~300 MB per read.
- C. One queue per profile, parallel only inside a flow: separate calls still wait.

## Choice

Still one browser per profile. Fair read-write lock: up to 3 concurrent reads, one tab each; a write waits for idle and runs alone. FIFO, so writes don't starve. Queue cap 16; past it, `PoolFull` with the busy code. Read = route with `access: "read"` and not irreversible, or a compiled step with only read ops. A read that hits a sign-in wall reruns as a write.

## When to switch

Not recorded.
