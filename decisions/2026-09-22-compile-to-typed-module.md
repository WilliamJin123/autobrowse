---
title: "Compiler: recording to editable outline to typed TS module, proven by test"
status: current
date: 2026-09-22
area: Workflows
replaces: []
replaced_by: []
covers: [src/compiler/index.ts, src/compiler/finish.ts, src/compiler/check.ts]
verified: b16131a
sources: [designs/2026-09-19-architecture.md, designs/2026-09-22-self-finishing-compile.md]
---
## Problem

A model's run must replay with no model. Each compile needed the same manual last mile: inputs, fill and submit split by a gate, a proof read after the irreversible act, a test.

## Options

- Whole-file generation over patches (09-22): a module is ~100 lines. Others not recorded.

## Choice

[`compile`](../how-it-works/compile.md) = structure, polish, render. The outline (beside the recording) is the editable source; the module renders from it with no model. A model may only finish `index.ts` and its test, judged by tsc and the workflow's own test, 3 rounds max. A failure restores the originals. A guard fails any round that drops a dependency.

## When to switch

Not recorded.
