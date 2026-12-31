---
title: "Embedded durable runtime: wren's turn code on node:sqlite, in-process"
status: current
date: 2026-11-16
area: Runtime and jobs
replaces: [2026-09-19-restate-durable-runtime]
replaced_by: []
covers: [src/runtime/index.ts, src/app/worker.ts]
verified: 259e14c7
sources: [designs/2026-11-16-local-runner.md, WA-1415, commit 8104c4c]
---
## Problem

After wren left Restate (11-09) the engine (run objects, Runs registry, `browser`, `do`, `sites`) had no server. `autobrowse run` couldn't run.

## Options

- A. wren's turn code with a SQLite store, in the worker process: picked.
- B. Shared runtime package with wren: couples releases; wren rejected it 11-09.
- C. Copy wren's Postgres adapter: Postgres before a server exists.
- D. Engine on wren's door: depends on wren prod and network.
- E. Keep Restate: always-on server on a 16 GB Mac.

DBOS, Temporal, Inngest, graphile-worker: each needs a server or Postgres. `node:sqlite` over better-sqlite3: no native build for npm users.

## Choice

Turn code ([durable execution](../how-it-works/durable-execution.md)) copied unchanged (since 12-09 a [shared package](2026-12-09-durable-queue-package.md)), so a move to shared Postgres swaps only the store. Single-writer dispatcher per file, held by a pid lock row; leases alone would double-run a turn after Mac sleep. CLI reaches the store through a `fetch` speaking wren's door routes, so it works with the worker down.

## When to switch

On a server or multiple machines: shared Postgres runtime. Done for this Mac 12-21: [runs on durable's door](2026-12-21-runs-on-durable-door.md); SQLite stays the npm default.
