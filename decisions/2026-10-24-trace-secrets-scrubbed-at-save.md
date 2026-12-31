---
title: "Playwright traces: secrets masked at save, everything else kept"
status: current
date: 2026-10-24
area: Trust
replaces: []
replaced_by: []
covers: [src/browser/trace-secrets.ts, src/shots/trace-scrub.ts]
verified: 259e14c7
sources: [designs/2026-10-24-trace-secrets.md]
---
## Problem

Playwright traces keep typed passwords, codes and session cookies, and traces are backed up to a bucket.

## Options

- Pause tracing around typing: later snapshots keep the value anyway; the run splits into several zips.
- The share scrubber: drops frames and bodies; local traces must stay whole for debugging.
- Mask at save: picked.

## Choice

At save, every secret field's value is cleared in every snapshot, and every secret this process holds is masked wherever it appears. Cookies and auth headers are masked (live session secrets). Frames, bodies and other typed text stay. The migration matches only secrets the traces and process hold; reading every credential would flood the audit log.

## When to switch

Not recorded. Known gap: a password typed by hand that the process never held.
