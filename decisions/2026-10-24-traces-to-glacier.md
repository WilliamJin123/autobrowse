---
title: "Trace archive: S3 Glacier IR, then Deep Archive; local disk swept"
status: current
date: 2026-10-24
area: Observability
replaces: []
replaced_by: []
covers: [src/shots/s3.ts, deploy/terraform/shots.tf]
verified: b16131a
sources: [designs/2026-10-24-trace-backup.md]
---
## Problem

Traces filled the Mac's disk (~8.5 GB/day from failed runs alone), and a trace is the main record of why a run failed.

## Options

- Cloudflare R2: rejected (token handling, as for the shots bucket).
- restic with a client-side key: zips don't chunk-dedup; a new binary and key per machine.
- Glacier IR first, over Deep Archive: instant reads for debugging.
- Lossy compaction (drop frames, re-encode): rejected; backups keep full fidelity.

## Choice

Traces stream to the shots bucket (private, SSE) in Glacier IR, transition to Deep Archive at 90 days (its minimum). Local disk is swept after backup. Retry traces are kept (owner: "redundant traces are useful"). No KMS: per-call cost.

## When to switch

If AWS must not be able to read traces: restic.
