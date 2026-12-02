---
title: One workflow system: old flows folded in, loops in the agent's code
status: current
date: 2026-10-29
area: Workflows
replaces: []
replaced_by: []
covers: [src/workflows/toolkit.ts, src/workflows/legs.ts, src/browser/code.ts]
verified: b16131a
sources: [designs/2026-10-29-one-workflow-system.md, designs/2026-10-29-explore-flow.md, WA-959]
---
## Problem

Hand-written flows, compiled workflows and an agent's acts were three systems. An agent on a site could not find the workflows that site already had, and a list job took one agent turn per page.

## Options

Loops: A, loops inside compiled workflows from the agent's script (picked); B, one `flow` call per page (100 agent turns); C, a loop tool (one more thing to learn); D, `repeat` and `if` fields in JSON (invents a language). Durability: A, save each call's result by what it does and its count at that URL (picked); B, positional replay as Restate does (an edited script no longer matches its journal); C, an `each` helper; D, one engine step per iteration.

## Choice

One system; the old flows became workflows with no compat path, and usage stayed the same (owner). The page's host picks the toolkit (owner: "if we're on cloudflare … the agent should just see the cloudflare workflows"). The agent's `code` is inline generated code that slots in beside the acts. Acts in `code` run once: a started act with no done stops the run and the agent says `ran` or `redo`; nothing guesses whether a site changed.

## When to switch

Not recorded.
