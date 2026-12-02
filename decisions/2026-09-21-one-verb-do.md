---
title: "do verb: one router from goal to route, workflow or tool"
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

The owner wanted one entry point for any chore from CLI, code or agent. Each route, workflow and flow had its own.

## Options

Not recorded.

## Choice

`do(goal, inputs)` in `src/do/doer.ts` dispatches to a site route, compiled workflow, flow or tool. An exact name match skips the model; otherwise the LLM picks one ability or none (`src/do/pick.ts`). If nothing fits, the agent explores once and the run compiles under the missing name, so the next call is code. Gates apply inside every leg.

## When to switch

Not recorded.
