---
title: A recording compiles to an outline and a typed module that a check proves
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

A model's run must become a workflow that runs again with no model. Every compile needed the same last mile by hand: plan inputs, the fill and the submit split by a gate, a proof read after the irreversible act, a test.

## Options

Whole files over patches (09-22): a rendered module is about 100 lines. Other options not recorded.

## Choice

`compile` runs structure, polish and render. The outline is saved beside the recording as the editable source; the module is rendered from it, so an edit needs no model. A model may finish only the workflow's `index.ts` and its test, under the judge a person uses: tsc and the workflow's own test, three rounds. A failed check restores the originals, so a finish never makes a workflow worse. A guard fails any round that drops a dependency the original used.

## When to switch

Not recorded.
