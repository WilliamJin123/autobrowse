---
title: Heal only the broken step, then prove the workflow
status: current
date: 2026-09-21
area: Workflows
replaces: []
replaced_by: []
covers: [src/agent/heal.ts]
verified: b16131a
sources: [designs/2026-09-21-healing.md]
---
## Problem

A compiled workflow breaks when a page changes. Rebuilding by rerunning gets one step further per run; the owner wanted healing as a first-class feature.

## Options

Not recorded.

## Choice

Deterministic first, the agent only at the break, deterministic again after. When neither the kept fix nor the repairer finds the control, an agent starts on the page where the step stopped and does that one act. What it did replaces that one op in the outline and that one statement in the module; everything else stays. Then the workflow is proven once; `healed` needs a passing proof. A step the agent cannot finish alone stays a paused session for a person; nothing is rewritten.

## When to switch

Not recorded.
