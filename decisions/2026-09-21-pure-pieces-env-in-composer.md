---
title: Pieces take their parts as arguments; only a composer reads the process
status: current
date: 2026-09-21
area: Run and change
replaces: []
replaced_by: []
covers: [package.json, src/sites/wire.ts, src/do/wire.ts]
verified: b16131a
sources: [designs/2026-09-21-sdk-layers.md]
---
## Problem

The owner wanted autobrowse usable as a library at any depth (owner, 09-21: "the full graph API + login + consent, but also the decoupled versions"). Code that reads the process env cannot run with a caller's own keys and stores.

## Options

Not recorded.

## Choice

One rule for the whole repo. A piece takes what it needs as arguments (`http`, `env`, `sink`, `llm`, `sites`) and never reads the process. One composer per module (`sitesFor`, `doerFor`, `makeLlm`, `loadSettings`) fills the defaults from the process; the worker and the CLI use the composers. Three layers stand alone: the verb, the site facade, the pieces. The `exports` map in `package.json` gives each its own entry.

## When to switch

Not recorded.
