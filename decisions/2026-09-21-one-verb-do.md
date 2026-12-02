---
title: One verb, do, routes a goal to whatever can do it
status: current
date: 2026-09-21
area: Workflows
replaces: []
replaced_by: []
covers: [src/do/doer.ts, src/do/pick.ts]
verified: b16131a
sources: [designs/2026-09-21-one-verb.md]
---
## Problem

The owner wanted one entry for a chore ("upload this to youtube", "deploy this on cloudflare workers") from a terminal, from code and from an agent. Each site route, workflow and flow had its own door.

## Options

Not recorded.

## Choice

`do(goal, inputs)` in `src/do/doer.ts`. It routes to a site route, a compiled workflow, a hand-written flow or a tool. An exact name matches with no model; else the model picks one ability or none (`src/do/pick.ts`). With nothing ready, the agent explores once and its run is compiled under the missing name, so the next same ask is fixed code. Gates hold inside every leg: the verb never skips a person's yes.

## When to switch

Not recorded.
