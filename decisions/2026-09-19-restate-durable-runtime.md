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

- A: Restate (picked): push. The server calls each handler over HTTP or as a Lambda invoke; nothing polls. One `ctx` object carries the journal (`ctx.run`), state per key (`ctx.get`/`set`), durable timers (`ctx.sleep`) and delayed sends. One binary with embedded storage, or Restate Cloud's free plan.
- B: Temporal: poll. Workers long-poll task queues, so a worker process stays up; Lambda workers came only in a 2026 preview. Self-host is a cluster: frontend, history, matching and worker services plus a database. Code splits into deterministic workflows and separate activities; no keyed state object.
- C: a Postgres job queue (pg-boss, Graphile Worker): poll, and no journal replay, so finished steps run again.

Picked for push over poll, the `ctx` object's range and no cluster to run (owner, 12-02), the same as wren.

## Choice

Restate Cloud, the engine wren picked on 09-17. Each workflow is a Restate virtual object (`makeRunObject`); side effects run as journaled calls, so a replay returns the recorded result. The `Runs` registry is a Restate object too. The live agent loop stays outside: a browser can't be replayed, so only its output is journaled (09-22).

## When to switch

Not recorded. Replaced 11-16: wren left Restate on 11-09, leaving the engine with no server; an always-on Restate server on a 16 GB Mac was rejected.
