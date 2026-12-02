---
title: "Payment gate: human approval before any spend, detected by element"
status: current
date: 2026-09-21
area: Trust
replaces: []
replaced_by: []
covers: [src/gates/payment.ts, src/gates/ask.ts]
verified: b16131a
sources: [designs/2026-09-21-payment-gate.md, designs/2026-09-22-secrets-and-money-sandbox.md]
---
## Problem

autobrowse reached a buy-credits form on its own (09-21). Owner: payment details need an approval gate.

## Options

Not recorded.

## Choice

Element-based detection (billing fields, spending buttons), not site-based, so an unmapped checkout still stops. Fail-safe bias: a false positive costs one question, a miss costs money. The element is found first, then approval is requested over a channel the person owns. A no, a 30-min timeout or no channel means refuse.

## When to switch

Not recorded.
