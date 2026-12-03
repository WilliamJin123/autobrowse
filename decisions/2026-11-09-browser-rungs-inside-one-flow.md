---
title: "Fallback chain in one flow: cookie API, intercept, UI"
status: current
date: 2026-11-09
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/ladder.ts]
verified: b16131a
sources: [designs/2026-11-09-opencli-audit.md, WA-1251.2, WA-1251.3]
---
## Problem

A browser read can get data via the site's JSON with the session, the JSON the page fetches on load, or the page itself. A fixed path breaks on site changes; each extra page open adds account traffic.

## Options

- A. Rungs inside one flow via `ladder(fp, rungs)`: one page, one profile lock, one pace slot. Picked.
- B. One flow per rung as separate facade legs: each fallback reopens the page and takes another pace slot.

## Choice

Fallback chain of [read rungs](../how-it-works/read-rungs.md) `cookie`, `intercept`, `ui`. Fall through only on `RungBroke` (404, non-JSON, bad shape). A 429, ban signal, cap, sign-in wall or captcha throws at once: falling back to clicks after a block looks more like a bot. Each fall is logged on the flow run; the answering rung is `via`. Sessionless public JSON is an `api` leg, not a rung.

## When to switch

Not recorded.
