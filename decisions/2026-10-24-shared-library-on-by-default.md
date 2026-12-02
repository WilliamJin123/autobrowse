---
title: "Shared flow library with on-device PII scrubbing, opt-out"
status: current
date: 2026-10-24
area: Workflows
replaces: []
replaced_by: []
covers: [src/share/share.ts, src/share/scrub.ts]
verified: b16131a
sources: [designs/2026-10-24-shared-library.md]
---
## Problem

Every install learns flows and fixes alone. A shared library needs traces and flows from many machines without their personal data.

## Options

- Opt-in: first advice; owner chose opt-out, disclosed in a first-run notice.
- Blurring screen frames: rejected; image redaction misses text. Frames are dropped.
- Presidio on device: rejected; an npm CLI can't require Python and Docker. It runs at Wren.

## Choice

Traces are scrubbed on device: exact known values first (what the run typed, what the profile holds), then patterns, then queued to Wren's ingest. `DO_NOT_TRACK` honored. Personal profiles, secret flows and the person's own browser never share. Registry updates come from Wren's gated job, so users need no GitHub account. A flow pack is refused if its source matches a PII pattern.

## When to switch

Recorded downgrade: a clean replay before approval, once packs ship with test accounts.
