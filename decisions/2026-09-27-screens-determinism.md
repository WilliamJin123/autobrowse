---
title: Screens give each known page one plain-code response
status: current
date: 2026-09-27
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/screens.ts]
verified: b16131a
sources: [designs/2026-09-27-screens.md, designs/2026-10-05-flow-fallback-audit.md]
---
## Problem

Cloudflare's sign-in changed under a flow because the browser remembered the account. Sites branch on state (a remembered account, a new device, an A/B test), and a linear script breaks on each branch.

## Options

Not recorded as a table. The doc's answer: strict determinism over a UI we do not own cannot be had.

## Choice

Determinism for every state seen once. A screen is a plain recognizer (URL, landmarks) and one handler. A model acts only on first sight, picking from a closed list, and the pick is checked by the page moving on and kept as data. Committing acts never go through the model. Walks use screens where the path branches; waits clear interrupts by the same mechanism.

## When to switch

Not recorded.
