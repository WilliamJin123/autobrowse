---
title: "Pull-based worker: desk polls wren's door (/rt/*)"
status: replaced
date: 2026-11-09
area: Runtime and jobs
replaces: []
replaced_by: [2026-12-21-runs-on-durable-door]
extends: [2026-09-19-restate-durable-runtime]
covers: [src/app/door-pull.ts, src/app/desk.ts]
verified: b16131a
sources: [commit 696e197, wren designs/2026-11-09-own-runtime.md (phase 5), designs/2026-11-16-local-runner.md]
---
## Problem

wren calls the desk for every signed-in site act. Under Restate Cloud the desk exposed a tunnel and Restate pushed. wren left Restate on 11-09.

## Options

- A: a pull-based worker: the desk long-polls wren's `/rt/*` door (picked): no inbound port; calls queue in Postgres while the Mac sleeps.
- B: push through a tunnel (Cloudflare Tunnel): the Restate-era path, but a public endpoint on the Mac and failed calls while it sleeps.
- C: a broker queue (SQS, Redis): pull semantics too, but another service when wren's own store already queues.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

Desk pulls (a long-polling worker; its note went with `door-pull.ts`, 12-21); no inbound port, calls queue in wren's store while the Mac sleeps. Handlers run whole with a plain `ctx`, no journal, so a rerun restarts the handler; the send journal ([idempotency keys](../how-it-works/idempotency-keys.md)) keeps keyed writes exactly-once. Contract is wren's four `/rt/*` routes; no shared imports. Calls the door doesn't serve go to the local runner.

## When to switch

Not recorded.
