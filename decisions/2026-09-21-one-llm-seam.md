---
title: "LLM gateway: one Llm seam; Claude Code CLI is one provider"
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

The owner wanted Claude Code (subscription, no API key) as a first-class model provider (09-21).

## Options

- A: Claude Code behind the same provider seam as the API models: built.
- B: autobrowse as an MCP server for Claude Code, which owns the loop: planned, not built.

## Choice

A. `makeLlm` (`src/llm/index.ts`) is the single provider switch. Every model call (explore, compile polish, repair, judges) goes through the `Llm` seam and is metered. The `claude-code` provider runs headless `claude -p` per call.

## When to switch

~2 s process spawn per call: fine for chores, wrong for a hot loop.
