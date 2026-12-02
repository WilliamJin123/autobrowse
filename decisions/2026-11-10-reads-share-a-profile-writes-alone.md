---
title: A pool per profile: reads share one browser in tabs, a write runs alone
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

One browser holds a profile, so separate reads on one account waited on each other.

## Options

A. A reader-writer pool per profile in the runner (picked). B. One browser per read from a profile copy: a copy forks the session cookies and costs about 300 MB a read. C. One line per profile, parallel only inside a flow: separate calls still wait.

## Choice

One browser per profile stays true. Up to 3 reads run side by side, each in its own tab; a write waits until the profile is idle and runs alone. Order is first in, first out, so a write is never starved. The queue holds 16; past that the call fails at once as `PoolFull` with the busy code. A read is a route with `access: "read"` that is not irreversible, or a compiled step with only read ops. A read that meets a sign-in wall runs again as a write.

## When to switch

Not recorded.
