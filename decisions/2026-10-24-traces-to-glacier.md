---
title: Traces go to Glacier IR, then Deep Archive; the disk is swept after backup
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

Traces filled the Mac's disk (failed runs alone made about 8.5 GB a day), and a trace is the main record of why a run failed.

## Options

- R2: rejected for the same reason as the shots bucket (tokens).
- restic with a client-side key: zips do not chunk-dedup, and it is a new binary and key per machine.
- Glacier IR over Deep Archive at first: instant reads for a debug.
- Lossy compaction (drop frames, re-encode): rejected; the backup keeps full fidelity.

## Choice

Traces stream to the shots bucket (private, encrypted at rest) in Glacier IR, and move to Deep Archive after 90 days, its minimum. The disk is swept after backup. Retry traces stay (owner: "redundant traces are useful"). No KMS: it costs per call.

## When to switch

If the owner wants AWS unable to read traces: restic.
