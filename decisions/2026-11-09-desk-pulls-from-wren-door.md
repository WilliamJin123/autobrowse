---
title: The desk pulls its calls from wren's door
status: current
date: 2026-11-09
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/app/door-pull.ts, src/app/desk.ts]
verified: b16131a
sources: [commit 696e197, wren designs/2026-11-09-own-runtime.md (phase 5), designs/2026-11-16-local-runner.md]
---
## Problem

wren calls the desk (`desk`, `claude`, `studio`, `calls`) for every signed-in site act. Under Restate Cloud the desk dialed a tunnel and Restate pushed calls to it. wren left Restate on 11-09.

## Options

Not recorded in autobrowse. The local runner doc (11-16) records the rejected follow-on: running the whole engine on wren's door (option D there).

## Choice

The desk pulls. It has no inbound port; calls wait in wren's store while the Mac sleeps. Each handler runs whole with a plain `ctx` and no journal, so a rerun starts the handler again; the send journal keeps each keyed write once. The contract is wren's four `/rt/*` routes: neither repo imports the other. A call the door does not serve goes to the local runner.

## When to switch

Not recorded.
