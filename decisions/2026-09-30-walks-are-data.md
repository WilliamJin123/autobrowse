---
title: "Walks: declarative JSON workflows run by one interpreter"
status: current
date: 2026-09-30
area: Workflows
replaces: []
replaced_by: []
extends: [2026-09-22-compile-to-typed-module]
covers: [src/walks/spec.ts, src/walks/flow.ts, src/walks/build.ts]
verified: 259e14c7
sources: [designs/2026-09-30-runs-and-walks.md, designs/2026-10-05-teach-mode.md, designs/2026-10-23-cut-runs.md]
---
## Problem

The owner wanted fixed workflows derived from successful runs (e.g. manual sign-ins in explore), with no per-site code.

## Options

- 10-05, walks vs record and compile: walks are data (pack, diff, run with no model); compiled code needs the buyer's trust.
- 10-23: extend walks, not compile; JSON with a schema over a text DSL with a parser to own.

## Choice

A walk is the screens a goal passes through, each matched by URL shape and landmarks, each with its ops. Built from successful runs; one interpreter runs it as a [state machine](../how-it-works/screen-state-machine.md): the page picks the next screen, so a new branch is a new screen, not a new script. One human-editable JSON file per walk; built-in sign-ins are [typed files in the repo](2026-11-26-sign-ins-as-branching-walks.md). `teach` turns a manual run into a walk; a cut file splits one run into several.

## When to switch

Not recorded.
