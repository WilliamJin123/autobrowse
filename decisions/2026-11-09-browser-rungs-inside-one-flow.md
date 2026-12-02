---
title: A browser read falls through rungs inside one flow: cookie, intercept, ui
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

A browser read can reach its data three ways: the site's own JSON with the session, the JSON the page fetches as it loads, or the page itself. A fixed way breaks when the site changes, and each extra page open adds traffic to an account.

## Options

A. Rungs inside one flow, via `ladder(fp, rungs)` (picked): one page, one profile lock, one pace slot. B. One flow per rung, listed as several browser legs in the facade: the facade logs each leg, but each drop opens the page again and takes another pace slot.

## Choice

Priorities: account safety, keep every field, uptime, upkeep. Each rung names a strategy (`cookie`, `intercept`, `ui`). A rung falls to the next only on `RungBroke`: a 404, a body that is not JSON, a shape that fails. A 429, a ban or block signal, a cap, a sign-in wall or a captcha throws at once and holds the route; dropping to clicks after a block looks more like a bot. Each fall is kept on the flow run row and the answering strategy is recorded as `via`. Public JSON with no session is an `api` leg on an open site, not a rung.

## When to switch

Not recorded.
