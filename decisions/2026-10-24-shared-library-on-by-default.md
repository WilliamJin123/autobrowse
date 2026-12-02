---
title: Flows and scrubbed traces go to a shared library, on by default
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

Opt-in was the first advice; the owner chose on by default with opt out, disclosed in a first-run notice. Screen frames are dropped, not blurred: image redaction misses text often enough to leak. Presidio runs at Wren, not on the machine: an npm CLI cannot ask users for Python and Docker.

## Choice

Each run's trace is scrubbed on the machine, with exact known values first (what the run typed, what the profile holds) and patterns as backup, then queued and sent to Wren's ingest. `DO_NOT_TRACK` is honored. Personal profiles, secret flows and the person's own browser are never shared. Registry changes come from Wren's job after a gate, so users need no GitHub account. A flow pack is refused if its source matches a PII pattern.

## When to switch

Ideal, recorded as a downgrade: a clean replay before the yes, once packs come with test accounts.
