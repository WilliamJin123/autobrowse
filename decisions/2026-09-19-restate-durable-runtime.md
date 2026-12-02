---
title: Restate runs the durable work
status: replaced
date: 2026-09-19
area: Runtime and jobs
replaces: []
replaced_by: [2026-11-16-local-sqlite-runner]
covers: []
verified: b16131a
sources: [designs/2026-09-19-architecture.md, designs/2026-09-22-observability.md, designs/2026-11-16-local-runner.md]
---
## Problem

A workflow step signs in, pays or posts. A crash mid-run must not repeat a finished act, and a run that waits for a person's yes must wait for days.

## Options

Not recorded.

## Choice

Restate, on Restate Cloud. Each workflow is a Restate object (`makeRunObject`); every side effect inside a step runs through a journaled call, so a replay returns the result and never acts twice. The `Runs` registry is a Restate object too. The live agent loop stays out of Restate: a browser cannot be replayed, so only its output is kept (09-22).

## When to switch

Not recorded. Replaced 11-16: wren left Restate for its own runtime on 11-09, the engine was left with no server, and an always-on Restate server on a 16 GB Mac was rejected.
