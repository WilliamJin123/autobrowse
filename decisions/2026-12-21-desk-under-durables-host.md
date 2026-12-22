---
title: "Supervised worker: the desk is a child of durable's host and updates itself"
status: current
date: 2026-12-21
area: Runtime and jobs
replaces: [2026-10-03-desk-deploy-by-poll]
replaced_by: []
covers: [src/app/desk.ts, src/app/self-update.ts]
verified: c8fae735
sources: [designs/2026-12-21-runs-on-durable-door.md]
---
## Problem

The desk's queue moved into durable on 12-21, but the desk kept two launchd jobs of its own: one to run it, one to update it. William, 12-21: "consolidate the desk into durable".

## Options

- Rename the two launchd jobs: no new code, but still two job runners to install and watch.
- A host-agent pool: one process per call, no object state, no open browser between calls.
- A long-lived child of durable's host: picked.

## Choice

durable's `deploy/mac/host.json` lists the desk under `workers`. The host starts it, starts it again 10 s after an exit, and stops it with itself. With `--self-update` the desk looks at HEAD every minute. A new commit that touches `src/`, `package.json` or the lockfile is loaded in a second process (`--check`) first. If it loads, the desk exits and the host starts the new code. If not, the old desk runs on and #ops hears of it once. Uncommitted edits under those paths hold the update.

Cost: when the host stops or is installed again, the desk stops too. Its runs are journaled in Postgres and go on after the start.

## When to switch

The desk moves to its own machine, or a host restart hurts a desk run.
