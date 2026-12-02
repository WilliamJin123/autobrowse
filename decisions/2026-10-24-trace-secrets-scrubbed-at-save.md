---
title: Secrets are masked in a trace when it is saved; the rest stays whole
status: current
date: 2026-10-24
area: Trust
replaces: []
replaced_by: []
covers: [src/browser/trace-secrets.ts, src/shots/trace-scrub.ts]
verified: b16131a
sources: [designs/2026-10-24-trace-secrets.md]
---
## Problem

Playwright traces keep typed passwords, codes and session cookies, and traces are backed up to a bucket.

## Options

- Pause tracing around the typing: later snapshots keep the field value anyway, and the run splits into several zips.
- The share scrubber: drops frames and bodies; a local trace must stay whole for debugging.
- Mask at save (picked).

## Choice

At save, every secret field loses its value in every snapshot, and every value this process holds is masked wherever it shows. Cookies and auth headers are masked: they are live session secrets. Frames, bodies and other typed text stay. The migration matches only secrets the traces and this process hold; reading every credential would flood the audit log.

## When to switch

Not recorded. A gap stays: a password typed in by hand that the process never held.
