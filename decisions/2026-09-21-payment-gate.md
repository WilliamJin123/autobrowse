---
title: "Payment gate: human approval before any spend, detected by element"
status: current
date: 2026-09-21
area: Trust
replaces: []
replaced_by: []
covers: [src/gates/payment.ts, src/gates/ask.ts]
verified: 259e14c7
sources: [designs/2026-09-21-payment-gate.md, designs/2026-09-22-secrets-and-money-sandbox.md]
---
## Problem

autobrowse reached a buy-credits form on its own (09-21). Owner: payment details need an approval gate.

## Options

- A: detect by element (billing fields, spend buttons), then ask a person over a channel they own; no, timeout or no channel means refuse (picked): fail-safe, catches an unmapped checkout.
- B: a list of payment sites: precise, but an unlisted site's checkout passes.
- C: a spend cap on a virtual card (Privacy.com): a hard ceiling, but money moves before any question.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

Element-based detection (billing fields, spending buttons), not site-based, so an unmapped checkout still stops. Fail-safe bias: a false positive costs one question, a miss costs money. The element is found first, then approval is requested over a channel the person owns. A no, a 30-min timeout or no channel means refuse. A yes given ahead, or auto-yes under a cap (off by default), answers without asking; a hard ceiling refuses at the ask. In explore, a person's yes covers a site's payment flow for 30 min (a yes given ahead or an auto-yes covers no act that charges: each meets the policy again): nobody is asked again, but the ceiling still refuses, and each act that charges or names an amount is a `flow` line in the spend ledger.

## When to switch

Not recorded.
