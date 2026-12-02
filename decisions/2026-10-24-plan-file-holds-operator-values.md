---
title: The operator's values live in a plan file, never in code
status: current
date: 2026-10-24
area: Workflows
replaces: []
replaced_by: []
covers: [src/workflows/plans.ts, src/compiler/lint.ts]
verified: b16131a
sources: [designs/2026-10-24-operator-defaults.md]
---
## Problem

Compiled workflows carried the operator's handles, emails and names as defaults in code, so they shipped in the npm package.

## Options

- `.default()` in code: ships in the package.
- A plan file under `~/.config` (picked): does not ship.
- An `operator() === "wren"` branch: a Wren literal by another name.

## Choice

Each workflow's saved plan is `<plansDir>/<workflow>.json`. Every start (CLI, UI, proof) merges it under what the caller gives. A compile writes it once from what the recording typed and never overwrites a value. A lint in code, not a prompt rule, fails a compile whose module holds a known value or a PII pattern.

## When to switch

Not recorded.
