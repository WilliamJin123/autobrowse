---
title: "Restate: durable execution for workflows"
status: replaced
date: 2026-09-19
area: Runtime and jobs
replaces: []
replaced_by: [2026-11-16-local-sqlite-runner]
covers: []
verified: b16131a
sources: [designs/2026-09-19-architecture.md, designs/2026-09-22-observability.md, designs/2026-11-16-local-runner.md]
---
## Problem

Steps sign in, pay or post. A crash mid-run must not repeat a finished act, and an approval wait can last days.

## Options

- A: Restate (picked): one binary or Restate Cloud's free plan; Virtual Objects give one writer per key; it pushes each call to the worker or to Lambda.
- B: Temporal: a server cluster to run (frontend, history, matching, plus a database) or Temporal Cloud, billed per action. Workers are long-lived pollers; Lambda workers came only in a 2026 preview. No keyed single-writer object: a workflow per key plus signals.
- C: a Postgres job queue (pg-boss, Graphile Worker): retries, but no journal replay, so finished steps run again.

Backfilled 12-02 from the spec's constraints (Lambda worker, one writer per key, free tier); the 09-17 notes kept no comparison.

## Choice

Restate Cloud, the engine wren picked on 09-17. Each workflow is a Restate virtual object (`makeRunObject`); side effects run as journaled calls, so a replay returns the recorded result. The `Runs` registry is a Restate object too. The live agent loop stays outside: a browser can't be replayed, so only its output is journaled (09-22).

## When to switch

Not recorded. Replaced 11-16: wren left Restate on 11-09, leaving the engine with no server; an always-on Restate server on a 16 GB Mac was rejected.
