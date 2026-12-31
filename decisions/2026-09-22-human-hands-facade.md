---
title: "Humanized input facade (Hands) for every click and keystroke"
status: current
date: 2026-09-22
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/human/index.ts]
verified: 259e14c7
sources: [designs/2026-09-22-human-hands.md, commit 388fd4a]
---
## Problem

Bot detection: dead-center clicks, teleporting pointer, uniform 50 ms keystrokes. The owner wanted human typing and mouse paths in one place.

## Options

- A: one input facade with pure planners (paths, pauses, typing rhythm) over Playwright's own acts (picked): actionability checks stay, tests are seeded.
- B: a stealth library (puppeteer-extra stealth, ghost-cursor): ready made, but per-library tuning, and ghost-cursor only moves the pointer.
- C: Playwright's plain acts: simplest, and the dead-center clicks and even keystrokes that bot checks flag.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

`Hands` (`think`, `click`, `type`, `press`), built by `handsFor(pace)`; flows, compiled workflows and the explore socket all use it. It picks only where and when; the act is Playwright's, so actionability checks apply (forced only when a field's own label covers the spot), and a failure falls back to the plain act. Pure planners with an injected RNG (seeded tests). One pace object; `PACE=fast` disables it. Its in-page reads (hit test, scroll owner, pointer dot) are typed page functions in `src/page/hands.ts`, run through the [page world](2026-12-02-page-code-own-project.md).

## When to switch

Not recorded.
