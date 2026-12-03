---
title: "Self-healing: an agent patches only the failing step, then re-proves"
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

Compiled workflows break when a page changes. Rebuild-by-rerun advances one step per run.

## Options

Not recorded.

## Choice

Deterministic, then an agent at the break, then deterministic ([heal](../how-it-works/heal.md)). If neither the cached fix nor the repairer finds the control, an agent starts on the failing page and does that one act. Its act replaces that one op in the outline and one statement in the module. One proof run follows; `healed` requires a pass. If the agent can't finish, the session pauses for a human and nothing is rewritten.

## When to switch

Not recorded.
