---
title: "Facade per site in its official REST shape: API first, Playwright fallback"
status: current
date: 2026-09-21
area: Browser
replaces: [2026-09-20-browser-legs-only-wren-owns-api-flows]
replaced_by: []
covers: [src/sites/types.ts, src/sites/facade.ts]
verified: 259e14c7
sources: [designs/2026-09-21-site-apis.md, designs/2026-11-09-opencli-audit.md]
---
## Problem

The caller (wren) needs one client per site and must never choose between API and browser. APIs are gated, partial or absent, and even API keys need a browser to create.

## Options

- A: one facade per site in the official REST shape, API leg first, browser leg as fallback (picked): the caller never chooses; a granted API swaps in with no caller change.
- B: a browser-only agent per site: one path, but slow, fragile, and blind to the API where one exists.
- C: separate API clients and browser flows, the caller picks: no facade to keep, but every caller learns each site's gaps.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

A `SiteApi` is routes in the official method, path and zod request schema. Each route may have an `api` leg and a `browser` leg (flow or compiled workflow, output mapped to the official response). API when the token and grants are held, else browser; `prefer: "browser"` overrides per route; neither leg means 501. `irreversible` routes are marked for the caller to gate like purchases; `spends` routes pass the payment gate. The facade bootstraps its own keys (developer-app flow, OAuth consent in the site's profile). Exposed over HTTP, CLI and the `sites` service; caps and ledger apply to both legs.

## When to switch

Not recorded. Recording a flow under a route's leg name moves it from none to browser with no code change.
