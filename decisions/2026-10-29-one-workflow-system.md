---
title: "Unified workflow system; agent-written loops with keyed at-most-once acts"
status: current
date: 2026-10-29
area: Workflows
replaces: []
replaced_by: []
extends: [2026-09-30-walks-are-data]
covers: [src/workflows/toolkit.ts, src/workflows/legs.ts, src/browser/code.ts]
verified: 9926e04
sources: [designs/2026-10-29-one-workflow-system.md, designs/2026-10-29-explore-flow.md, WA-959]
---
## Problem

Hand-written flows, compiled workflows and agent acts were three systems. An agent couldn't find a site's existing workflows, and a list job cost one agent turn per page.

## Options

Loops:
- A: loops inside compiled workflows from the agent's script: picked.
- B: one `flow` call per page: ~100 agent turns.
- C: a loop tool: one more API.
- D: `repeat`/`if` fields in JSON: invents a language.

Durability:
- A: memoize each call's result by action plus its count at that URL: picked.
- B: positional replay (Restate-style): an edited script no longer matches its journal.
- C: an `each` helper. D: one engine step per iteration.

## Choice

One system; old flows became workflows with no compat path. The page's host scopes the toolkit (on Cloudflare, the agent sees Cloudflare workflows). The agent's `code` is inline generated code beside the acts. Acts in `code` are at-most-once ([act journal](../how-it-works/act-journal.md)): a started-but-unfinished act halts the run until the agent answers `ran` or `redo`.

## When to switch

Not recorded.
