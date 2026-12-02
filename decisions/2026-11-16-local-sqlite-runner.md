---
title: The engine runs in the desk process on one SQLite file
status: current
date: 2026-11-16
area: Runtime and jobs
replaces: [2026-09-19-restate-durable-runtime]
replaced_by: []
covers: [src/runtime/sqlite.ts, src/runtime/dispatcher.ts, src/runtime/door.ts]
verified: b16131a
sources: [designs/2026-11-16-local-runner.md, WA-1415, commit 8104c4c]
---
## Problem

From 11-09 the engine (run objects, the Runs registry, `browser`, `do`, `sites`) had no server: wren had left Restate, and wren's door does not serve run objects. `autobrowse run` could not run.

## Options

Priorities: no lost or doubled acts; autobrowse on its own; the least new infrastructure; one runtime.

- A. wren's turn code with a SQLite store, inside the desk process (picked).
- B. One shared runtime package with wren now: ties the two releases; rejected by wren on 11-09.
- C. Copy wren's Postgres adapter: brings Postgres in before autobrowse runs on a server.
- D. Run the engine on wren's door: autobrowse depends on wren's prod and the network.
- E. Keep Restate: an always-on server on a 16 GB Mac.

DBOS, Temporal, Inngest and graphile-worker each need a server or Postgres. `node:sqlite` over better-sqlite3: no native build for npm users.

## Choice

A. The turn code is copied from wren unchanged, so a later move to a shared Postgres runtime swaps only the store. One dispatcher per file, held by a pid lock row; leases alone would double a live turn after the Mac sleeps past them. The CLI reaches the store through a `fetch` that speaks wren's door routes, so it works while the desk is down.

## When to switch

When autobrowse runs on a server or on more than one machine: move to the shared Postgres runtime.
