---
title: "Restate: durable execution for workflows"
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

Steps sign in, pay or post. A crash mid-run must not repeat a finished act, and an approval wait can last days.

## Options

Not recorded.

## Choice

Restate Cloud. Each workflow is a Restate virtual object (`makeRunObject`); side effects run as journaled calls, so a replay returns the recorded result. The `Runs` registry is a Restate object too. The live agent loop stays outside: a browser can't be replayed, so only its output is journaled (09-22).

## When to switch

Not recorded. Replaced 11-16: wren left Restate on 11-09, leaving the engine with no server; an always-on Restate server on a 16 GB Mac was rejected.
