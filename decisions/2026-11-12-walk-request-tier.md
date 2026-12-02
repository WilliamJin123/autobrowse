---
title: A read-only walk answers from the site's own JSON call first
status: current
date: 2026-11-12
area: Workflows
replaces: []
replaced_by: []
covers: [src/walks/calls.ts]
verified: b16131a
sources: [designs/2026-11-12-walk-request-tier.md, designs/2026-11-12-agent-browser-audit.md, WA-1352]
---
## Problem

A read walk clicks through pages each run, though the page fetched the same data as JSON. Clicks are slow and break on layout changes.

## Options

Picked: calls learned on UI runs (A), reads only (W1). Legs first went in the walk file (X); goldfish moved them to a side file per profile (Y), which also cleared a hand-edit race.

## Choice

A UI run listens to the page's calls; once it reaches the goal, each output is traced to the call whose JSON holds it. A call the start page makes is taken as it loads; one an act made is sent again from the page with `fetch`. The walk answers from those legs and clicks only when a call breaks. Legs belong to a profile, so they live beside the walk, not in it.

## When to switch

Not recorded. Writes are out of scope (W1).
