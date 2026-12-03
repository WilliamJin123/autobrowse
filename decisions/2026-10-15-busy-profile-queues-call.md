---
title: "Busy profile: the call waits on a durable sleep, never fails"
status: current
date: 2026-10-15
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/browser/profile-wait.ts]
verified: b16131a
sources: [designs/2026-10-15-profile-wait.md]
---
## Problem

A profile opens in one browser at a time. A desk call that hit a profile held by an explore session failed, and the scheduler read it as a failed post.

## Options

- A: wait on a durable sleep, then run once; the busy try is a value, not a throw; past the bound, `not sent` with a busy status (picked).
- B: fail fast and let the scheduler retry: simple, but the scheduler read it as a failed post.
- C: preempt the holder every time: no wait, but it kills a person's explore or teach session.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

One wrapper in the service, so every desk call gets it: wait for the profile ([PID lock file](../how-it-works/pid-lock-file.md)) with a durable sleep, then run once. The busy try is a value, not a throw, so it doesn't spend the write's single attempt. Past the bound it returns `not sent` with a busy status ("retry next tick"). A write may preempt only an explore or agent session idle for a while; desk, CLI and teach sessions are never closed.

## When to switch

Not recorded.
