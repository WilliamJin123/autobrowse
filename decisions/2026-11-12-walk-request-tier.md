---
title: "Learned XHR replay tier for read walks, UI fallback"
status: current
date: 2026-11-12
area: Workflows
replaces: []
replaced_by: []
extends: [2026-09-30-walks-are-data]
covers: [src/walks/calls.ts]
verified: b16131a
sources: [designs/2026-11-12-walk-request-tier.md, designs/2026-11-12-agent-browser-audit.md, WA-1352]
---
## Problem

Read walks click through pages every run though the page fetched the same JSON. Clicks are slow and break on layout changes.

## Options

Calls learned on UI runs (A), reads only (W1): picked. Legs first stored in the walk file (X); moved to a per-profile side file (Y), which also removed a hand-edit race.

## Choice

A UI run records network calls ([learned request replay](../how-it-works/learned-request-replay.md)); on goal, each output is traced to the call whose JSON holds it. Start-page calls are captured on load; act-triggered calls are replayed in-page via `fetch`. The walk answers from those legs and clicks only when one breaks. Legs are per profile, stored beside the walk.

## When to switch

Not recorded. Writes out of scope (W1).
