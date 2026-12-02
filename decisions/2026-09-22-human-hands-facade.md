---
title: Every act goes through one human-hands facade
status: current
date: 2026-09-22
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/human/index.ts]
verified: b16131a
sources: [designs/2026-09-22-human-hands.md]
---
## Problem

Sites look for bots: clicks dead in the middle, a pointer that jumps, keys an even 50 ms apart. The owner asked for human typing and mouse paths in one easy-to-find place.

## Options

Not recorded.

## Choice

One door, `Hands` (`think`, `click`, `type`, `press`), built by `handsFor(pace)`. Every caller goes through it: hand-written flows, compiled workflows and the explore socket. The human part only picks where and when; the click itself is still Playwright's, so its checks apply, and a failure in the human part falls back to the plain act. The plans are pure and take a random source, so tests are seeded. The pace is one named object; `PACE=fast` turns it off.

## When to switch

Not recorded.
