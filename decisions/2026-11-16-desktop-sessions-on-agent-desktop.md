---
title: Desktop sessions run on agent-desktop and share explore's steering
status: current
date: 2026-11-16
area: Workflows
replaces: [2026-09-21-desktop-leg-over-system-events]
replaced_by: []
covers: [src/desktop/session.ts, src/desktop/mac.ts, src/explore/steer.ts]
verified: b16131a
sources: [designs/2026-11-16-autocomp-desktop.md, WA-1411]
---
## Problem

An agent must drive any Mac app the way explore drives a page: the same journal, steering, overlay and compile.

## Options

Engine: our own (rejected: re-solves edge cases agent-desktop logged), agent-desktop whole (rejected: no steering, secrets or compile), or agent-desktop as the engine inside autobrowse (picked; owner: "A. is fine"). Session shape: A, a page made optional in explore; B, shared steering and an own server; C, an own server with copied steering; D, explore plus a blank browser. Priorities, in order: no regression in explore, one steering code, small blast radius. B.

## Choice

agent-desktop, pinned to one exact version, called through its CLI with JSON out, never its MCP server. The System Events path is deleted; the shell and the root helper stay ours. `src/desktop/session.ts` is its own server; steering lives once in `src/explore/steer.ts` behind a `Scene` port. Refs are never stored: replay finds each target again. Input goes headed only when the app refuses, behind a focus guard. No second CLI name.

## When to switch

Not recorded.
