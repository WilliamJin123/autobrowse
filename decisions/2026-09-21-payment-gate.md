---
title: Any act that spends money waits for a person's yes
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

autobrowse reached a buy-credits form on its own (09-21). The owner: billing needs an approval gate for filling in payment details.

## Options

Not recorded.

## Choice

Money is a person's decision; the machine finds the surface and stops. Detection is by the element (a billing field, a button that spends), not by the site, so a checkout nobody mapped still stops. A false positive costs one question; a miss costs money. The element is found first, then the person is asked over a channel they own. A no, no answer in 30 minutes or no channel refuses the act, and nothing happens.

## When to switch

Not recorded.
