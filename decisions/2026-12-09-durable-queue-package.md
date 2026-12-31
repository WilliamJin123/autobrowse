---
title: "Shared package: the durable queue core in @william_jin/durable, never copied"
status: current
date: 2026-12-09
area: Runtime and jobs
replaces: []
replaced_by: []
extends: [2026-11-16-local-sqlite-runner]
covers: [src/runtime/index.ts, src/runtime/sdk.ts]
verified: 259e14c7
sources: [designs/2026-12-09-durable-package.md, durable: designs/2026-12-10-runtime-split.md, WA-1648, William 2026-12-09 ("Wren can use the queue, not the other way around")]
---
## Problem

The turn core lived in wren and autobrowse held a hand copy, 50 lines behind. The queue named wren in its code and docs, so the dependency pointed the wrong way.

## Options

- A. Own package `@william_jin/durable` (core, store contract, SQLite store, conformance suite): picked.
- B. Subpath of autobrowse: wren's server runtime would pull a browser package and its releases.
- C. Flip the copy (autobrowse the source, wren copies): still two copies that drift.

## Choice

Ranked: one direction with no copies, then what a new system must install, then release friction. A wins the first two. Autobrowse and wren import the package at a pinned version and move when each chooses, which removes the release coupling the [SQLite runner](2026-11-16-local-sqlite-runner.md) card rejected a shared runtime for. `src/runtime/` re-exports it with the same API. Its core and SQLite store name neither consumer. Partly replaced 12-10: the Postgres store, host agent and jobs CLI moved into the package too (durable `decisions/2026-12-10-runtime-split.md`). Jobs waited in wren's Postgres until 12-21 ([runs on durable's door](2026-12-21-runs-on-durable-door.md)).

## When to switch

A second store needs code the contract cannot hold: widen `RuntimeStore` in the package, not in a consumer.
