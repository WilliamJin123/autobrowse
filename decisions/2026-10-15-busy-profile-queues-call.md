---
title: A busy browser profile queues a call, never fails it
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

A Chrome profile opens in one browser at a time. A desk call that met a profile held by an explore session failed, and a scheduler read that as a failed post.

## Options

Not recorded.

## Choice

One wrapper in the service, so every desk call gets it. The call waits for the profile with a durable sleep and runs once. The busy try is kept as a value, not thrown, so it never spends the write's one attempt. Past the bound it answers `not sent` under the busy status, which a caller reads as "try next tick". A write may take the profile only from an explore or agent session nobody has driven for a while; desk, CLI and teach sessions are never closed.

## When to switch

Not recorded.
