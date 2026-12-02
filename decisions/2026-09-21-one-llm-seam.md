---
title: Every model call goes through one Llm seam; Claude Code is one provider
status: current
date: 2026-09-21
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/llm/index.ts, src/llm/claude-code.ts]
verified: b16131a
sources: [designs/2026-09-21-claude-code-driver.md]
---
## Problem

The owner wanted Claude Code to power the steps (owner, 09-21: "a first-class option beside the API"), with no API key.

## Options

A, Claude Code as the model behind the same seam the API providers use (built). B, autobrowse as Claude Code's tools through an MCP server, where Claude Code owns the loop (planned, not built).

## Choice

A. `makeLlm` in `src/llm/index.ts` is the one place a provider is chosen. Every model call (explore steps, compile polish, repair, judges) goes through the `Llm` seam and is counted. The `claude-code` provider runs headless `claude -p` per call on the person's subscription, with no key.

## When to switch

Each call starts a process (about 2 s): fine for chores, wrong for a hot loop.
