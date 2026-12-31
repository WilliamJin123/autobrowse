---
title: "Agent action batching, bounded by code (maxBatch 6)"
status: current
date: 2026-10-20
area: Workflows
replaces: []
replaced_by: []
covers: [src/agent/explorer.ts]
verified: 259e14c7
sources: [designs/2026-10-20-batched-plans-and-resume.md]
---
## Problem

One model call per act is slow and costly. A model planning many acts can run past a page it never saw.

## Options

Not recorded beyond size: owner asked for 5-8 acts, configurable, never 20-step plans.

## Choice

The agent plans a batch (`maxBatch` 6). A precondition, the act's kind or the page state ends the batch, so over-planning runs at most one screen's worth. A miss is stored on the step record, not as a journal note, which would change the compile. `maxBatch` 1 equals the pre-batching behavior.

## When to switch

Not recorded.
