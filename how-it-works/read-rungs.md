---
title: "Read rungs: site JSON with the session, then intercepted JSON, then the page"
covers: [src/browser/ladder.ts]
verified: de9143a
---
## In one line

A browser read tries `cookie → intercept → ui` inside one flow. It falls a rung only on `RungBroke` (the way broke); a block throws at once.

## The pattern

Strategy chain (chain of responsibility) with typed fall-through: each rung is one strategy for the same answer, cheapest to the page first. Only a "this way broke" error falls through; a "you are blocked" error stops the chain. Reference: OpenCLI's strategy order (audit in `designs/2026-11-09-opencli-audit.md`).

## How it works here

1. **Rungs** (`STRATEGIES`):
   - `cookie`: the site's own JSON endpoint, called with the signed-in session;
   - `intercept`: the JSON the page fetches as it loads, caught off the network;
   - `ui`: read the rendered page.
2. **Fall.** `ladder()` runs each rung. `RungBroke` (a 404, a body that is not JSON, a shape that does not fit) records `{strategy, why}` in `fell` and tries the next.
3. **Stop.** Any other error (429, a block, a cap, a sign-in wall, a captcha) throws at once. Clicks after a block look more like a bot, not less.
4. **Out.** `{value, via, fell}`: the answer, the rung that gave it, and each rung that fell. All failed: `AccessRefused("upstream_broken")` with every reason.
5. **One flow.** All rungs share the flow's page lock and pace slot, so a fall costs no new lock or slot.

## Edge cases

- **Silent drift.** A `cookie` rung that starts to fall every run still answers via `intercept`; `fell` in the result is the signal to fix it.
- **Not the fetch ladder.** This is for signed-in reads in the browser. Anonymous page fetches climb the [fetch ladder](fetch-ladder.md).

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Fallback chain in one flow: cookie API, intercept, UI](../decisions/2026-11-09-browser-rungs-inside-one-flow.md)
<!-- /used-by -->
