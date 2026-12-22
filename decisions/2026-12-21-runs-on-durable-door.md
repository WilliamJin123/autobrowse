---
title: "Runs on durable's door on this Mac (namespace autobrowse); npm users keep SQLite"
status: current
date: 2026-12-21
area: Runtime and jobs
replaces: [2026-11-09-desk-pulls-from-wren-door]
replaced_by: []
extends: [2026-11-16-local-sqlite-runner]
covers: [src/app/worker.ts, src/app/client.ts, src/app/upkeep.ts]
verified: c8fae735
sources: [designs/2026-12-21-runs-on-durable-door.md, WA-1838.5]
---
## Problem

wren's door went down with its box (12-20). The worker took its calls from that door, so it could not start, and `autobrowse job start` stayed pending. autobrowse's runs sat in their own SQLite file, apart from careers' runs in durable's Postgres: no pause, no dead letters, no schedules.

## Options

- A. durable's pg `Dispatcher`, straight to db `durable`, journaled turns (picked). Gates that wait days, sleeps and object state work as on SQLite; claims are leased rows.
- B. The door's `/rt/*` pull over HTTP, as with wren: a pulled call has no journal, so a workflow's gate state and steps are lost on a rerun.
- C. Host-agent pools: one process per call, no object state.
- D. Keep the worker on its SQLite file only: least change, but two job systems on one Mac and no pause.

## Choice

Setting `runtime: door` (William, 12-21: "fold it into the durable door … a separate queue topic … pause anything"). The CLI sends every call to the door at 127.0.0.1:4780 with DURABLE_DOOR_TOKEN. The worker registers its services in namespace `autobrowse` and claims only those rows. Its upkeep is service `Upkeep`, run by durable schedules `autobrowse-disk` (15 min), `autobrowse-probe` and `autobrowse-upstream` (6 h). `durable jobs pause autobrowse "why"` holds all of it at claim. `runtime: sqlite` stays the default: npm users need no Postgres, and `postgres` loads only in door mode.

## When to switch

A second machine: point its worker at the same database. Many owners: a grant per owner at the door.
