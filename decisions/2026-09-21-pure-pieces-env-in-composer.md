---
title: "Dependency injection: pure modules, env read only in composers"
status: current
date: 2026-09-21
area: Run and change
replaces: []
replaced_by: []
covers: [package.json, src/sites/wire.ts, src/do/wire.ts]
verified: 259e14c7
sources: [designs/2026-09-21-sdk-layers.md]
---
## Problem

The owner wanted autobrowse usable as a library at any layer (09-21). Code that reads `process.env` can't run with a caller's own keys and stores.

## Options

Not recorded.

## Choice

Repo-wide dependency injection: modules take deps as arguments (`http`, `env`, `sink`, `llm`, `sites`) and read the process only as a default or a local knob. One composition root per module (`sitesFor`, `doerFor`, `makeLlm`, `loadSettings`) wires defaults from the process; the worker and CLI use composers. Three standalone layers (`do`, site facade, pieces), each with its own `exports` entry.

## When to switch

Not recorded.
