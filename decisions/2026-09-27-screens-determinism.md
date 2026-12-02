---
title: "Screen state machine: recognizer and handler per known page"
status: current
date: 2026-09-27
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/screens.ts]
verified: 622b100
sources: [designs/2026-09-27-screens.md, designs/2026-10-05-flow-fallback-audit.md]
---
## Problem

Sites branch on state (remembered account, new device, A/B test), and linear scripts break on each branch. Cloudflare's sign-in changed under a flow because the browser remembered the account.

## Options

Not recorded. The doc's position: strict determinism over a UI we don't own is impossible.

## Choice

Deterministic for every state seen once. A screen is a plain recognizer (URL, landmarks) plus one handler ([screen state machine](../how-it-works/screen-state-machine.md)). The LLM acts only on first sight, choosing from a closed set; the choice is verified by the page advancing and stored as data. Committing acts never go through the LLM. Walks use screens at branch points; waits clear interrupts the same way.

## When to switch

Not recorded.
