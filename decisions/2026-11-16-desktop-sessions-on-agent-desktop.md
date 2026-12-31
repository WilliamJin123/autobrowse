---
title: "agent-desktop as the desktop engine behind a shared Scene port"
status: current
date: 2026-11-16
area: Workflows
replaces: [2026-09-21-desktop-leg-over-system-events]
replaced_by: []
covers: [src/desktop/session.ts, src/desktop/mac.ts, src/explore/steer.ts]
verified: 259e14c7
sources: [designs/2026-11-16-autocomp-desktop.md, WA-1411]
---
## Problem

An agent must drive any Mac app the way explore drives a page: same journal, steering, overlay, compile.

## Options

Engine:
- Own: re-solves edge cases agent-desktop logged.
- agent-desktop whole: no steering, secrets or compile.
- agent-desktop as engine inside autobrowse: picked (owner: "A. is fine").

Session shape:
- A. Page optional in explore: 251 `page` uses need guards; high regression risk.
- B. Shared steering, own server: picked.
- C. Own server, copied steering: two copies drift; a fix lands in one.
- D. Explore plus a blank browser: a 1-2 GB browser for nothing; page commands make no sense.

## Choice

agent-desktop pinned exact, via CLI with JSON out, never MCP. System Events path deleted; shell and root helper stay ours. `src/desktop/session.ts` is its own server; steering lives once in `src/explore/steer.ts` behind a `Scene` port. Refs never stored; replay re-resolves targets. Headed input only when the app refuses or the act asks for human typing, behind a focus guard.

## When to switch

Not recorded.
