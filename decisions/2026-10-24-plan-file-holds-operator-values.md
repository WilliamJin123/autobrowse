---
title: "Operator config in a plan file, never in compiled code"
status: current
date: 2026-10-24
area: Workflows
replaces: []
replaced_by: []
covers: [src/workflows/plans.ts, src/compiler/lint.ts]
verified: 259e14c7
sources: [designs/2026-10-24-operator-defaults.md]
---
## Problem

Compiled workflows carried the operator's handles, emails and names as code defaults, so they shipped in the npm package.

## Options

- `.default()` in code: ships in the package.
- Plan file under `~/.config`: picked; doesn't ship.
- An `operator() === "wren"` branch: a hard-coded literal by another name.

## Choice

Each workflow's plan is `<plansDir>/<workflow>.json`, merged under caller inputs on every start (CLI, UI, proof). A compile writes it once from the recording's typed values, never overwriting. A code lint, not a prompt rule, reports a known value or a PII pattern in a compiled module and fails a `finish` round on it.

## When to switch

Not recorded.
