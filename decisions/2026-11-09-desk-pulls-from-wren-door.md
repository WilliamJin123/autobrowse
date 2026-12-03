---
title: "Pull-based worker: desk polls wren's door (/rt/*)"
status: current
date: 2026-11-09
area: Runtime and jobs
replaces: []
replaced_by: []
extends: [2026-09-19-restate-durable-runtime]
covers: [src/app/door-pull.ts, src/app/desk.ts]
verified: b16131a
sources: [commit 696e197, wren designs/2026-11-09-own-runtime.md (phase 5), designs/2026-11-16-local-runner.md]
---
## Problem

wren calls the desk for every signed-in site act. Under Restate Cloud the desk exposed a tunnel and Restate pushed. wren left Restate on 11-09.

## Options

Not recorded here. The local runner card (11-16) rejects the follow-on: whole engine on wren's door (D).

## Choice

Desk pulls ([long-polling worker](../how-it-works/long-polling-worker.md)); no inbound port, calls queue in wren's store while the Mac sleeps. Handlers run whole with a plain `ctx`, no journal, so a rerun restarts the handler; the send journal ([idempotency keys](../how-it-works/idempotency-keys.md)) keeps keyed writes exactly-once. Contract is wren's four `/rt/*` routes; no shared imports. Calls the door doesn't serve go to the local runner.

## When to switch

Not recorded.
