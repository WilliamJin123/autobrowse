---
title: Each site is one facade in its official REST shape: API when allowed, browser when not
status: current
date: 2026-09-21
area: Browser
replaces: [2026-09-20-browser-legs-only-wren-owns-api-flows]
replaced_by: []
covers: [src/sites/types.ts, src/sites/facade.ts]
verified: b16131a
sources: [designs/2026-09-21-site-apis.md, designs/2026-11-09-opencli-audit.md]
---
## Problem

The caller (wren) needs one client per site and must never pick between an official API and a browser. APIs are gated, partial or absent, and the keys themselves need a browser to make.

## Options

Not recorded. It replaced the 09-20 rule that API work lives in wren. The owner's decision: use of a site through this repo is the same as the site's own REST API, with the leg chosen behind the route.

## Choice

A `SiteApi` is a list of routes in the official method, path and zod request shape. A route may hold an `api` leg and a `browser` leg; a browser leg is a hand-written flow or a compiled workflow, and its output maps back to the official answer. The API answers first when its token is held and its grants are held; the browser answers otherwise; `prefer: "browser"` flips it for a route. A route with neither leg answers 501. A route that publishes is `irreversible`, so an orchestrator gates it like a purchase; a route that can start spending is `spends`, and the facade runs it through the payment gate before the API leg. The facade also makes the keys it needs: setup steps run a developer-app flow and an OAuth consent in the site's own logged-in profile. Callers reach it as HTTP, a CLI and the `sites` service; every call passes the caps and the ledger whichever leg answers.

## When to switch

Not recorded. Recording a flow under a route's leg name turns a route from none to browser with no code change.
