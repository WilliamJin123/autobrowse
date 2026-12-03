---
title: "Resume from the last screen, keyed by call key"
status: current
date: 2026-10-20
area: Workflows
replaces: []
replaced_by: []
extends: [2026-09-19-restate-durable-runtime]
covers: [src/browser/resume.ts]
verified: b16131a
sources: [designs/2026-10-20-batched-plans-and-resume.md]
---
## Problem

A durable call that failed mid-flow restarted at step 1 on retry, repeating screens already passed.

## Options

- Restate-style replay of each act: rejected; once the browser closes, page state is gone, so a replayed skip does nothing.

## Choice

A checkpoint file per failed call key stores the page it stopped on (origin and path; query only if the caller chose it). The retry opens that page and the walk matches its screen. On by default when a key exists; same profile only. A resumed try that fails in its own code without moving deletes the record, so the next try starts clean.

## When to switch

Not recorded.
