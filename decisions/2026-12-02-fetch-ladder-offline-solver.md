---
title: "Fetch ladder: Deno-compiled sandbox runs wall scripts, link-preview UA rung"
status: current
date: 2026-12-02
area: Browser
replaces: []
replaced_by: []
covers: [src/reach/ladder.ts, src/reach/solver.ts, scripts/build-solver.sh]
verified: 259e14c7
sources: [WA-1521, wren designs/2026-10-18-fetch-ladder.md, github.com/Belluxx/sharp-search (MIT)]
---
## Problem

`GET /fetch` jumped from `impersonate` to a 0.8–2.7 GB stealth browser, though many walls are only a JavaScript check or let link-preview bots through. Running a wall's scripts runs untrusted code.

## Options

- Deno compile, no permissions: one binary; files, env (but two names) and network denied by the runtime; heap cap flag; process-group kill. 84 MB binary built outside the npm package.
- Node `--permission`: no new runtime; Node 24 denies files but not network.
- In-process `node:vm`: no process cost; Node states vm is not a security boundary.
- QuickJS (WASM): strong isolation; no DOM engine like happy-dom runs well in it.

## Choice

Two rungs between `impersonate` and `render` of the [fetch ladder](../how-it-works/fetch-ladder.md). `solve`: the wall page runs in happy-dom inside a Deno sandbox (no permissions but two env names). It answers with the navigation, same-site POSTs and cookies the scripts made. The parent sends them as Chrome (`impit`) with one cookie jar per climb, same origin only. It skips the walls listed in `BROWSER_ONLY`. `preview`: Slackbot, then facebookexternalhit. A `sparse` page skips `impersonate`; a `preview-thin` answer climbs on. When every rung is blocked, the climb returns the blocked page with the most text. Priorities: no page code with any rights, then pages passed before a browser, then speed.

## When to switch

A wall in `BROWSER_ONLY` clears offline in the bench (`bench/ladder-bots.ts`). Node's permission model denies network.
