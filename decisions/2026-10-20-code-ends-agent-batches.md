---
title: The code ends an agent's batch of acts, not the model
status: current
date: 2026-10-20
area: Workflows
replaces: []
replaced_by: []
covers: [src/agent/explorer.ts]
verified: b16131a
sources: [designs/2026-10-20-batched-plans-and-resume.md]
---
## Problem

One model call per act is slow and costly. A model that plans many acts at once can run past a page it never saw.

## Options

Not recorded beyond the size: the owner asked for 5 to 8 acts, configurable, never 20-step plans.

## Choice

The agent plans a batch, `maxBatch` 6 by default. A precondition, the act's kind or the page's state ends the batch, so a model that plans too far runs at most one screen's worth. A miss is kept on the step record, not as a journal note, since a note would change the compile. `maxBatch` 1 makes the same calls as before batching.

## When to switch

Not recorded.
