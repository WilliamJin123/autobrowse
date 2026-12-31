---
title: "Proxy escalation: a site that blocks the home line moves to a proxy exit"
status: current
date: 2026-12-20
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/egress.ts, src/browser/blocks.ts, src/browser/exit-meter.ts]
verified: 259e14c7
sources: [designs/2026-12-20-proxy-escalation.md]
---
## Problem

A fixed site map (`EGRESS_SITES`) cannot react: SmartRecruiters' DataDome blocked the home IP and 9 runs died before env changed. Residential bytes cost $1-8/GB.

## Options

- A: the fixed map only.
- B: escalate on a block, per site, for a while.
- C: every signed-out site through the proxy.
- D: a provider pool with health scores.

Priorities (owner, 12-20): pay only for blocks; off unless a proxy is set up.

## Choice

B. Off unless `EGRESS_ESCALATE` names an exit with a URL. A block on the home line marks the site hot (`egress.json`, shared under a lock); the run ends retryable and its retry launches through the exit, one sticky IP per launch. One proxy try per run; a block there, a full run, day or launch cap goes to a person. Signed-in sites never escalate; a hand map wins. Behind any exit on Chromium: no images, media or fonts (captcha pictures load; `_LEAN=0` turns it off), bytes counted from CDP.

## When to switch

D when a second provider is bought, or one exit's pass rate drops. C if most signed-out sites block.
