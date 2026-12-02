---
title: "Humanized input facade (Hands) for every click and keystroke"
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

Bot detection: dead-center clicks, teleporting pointer, uniform 50 ms keystrokes. The owner wanted human typing and mouse paths in one place.

## Options

Not recorded.

## Choice

`Hands` (`think`, `click`, `type`, `press`), built by `handsFor(pace)`; flows, compiled workflows and the explore socket all use it. It picks only where and when; the act is Playwright's, so actionability checks apply, and a failure falls back to the plain act. Pure planners with an injected RNG (seeded tests). One pace object; `PACE=fast` disables it.

## When to switch

Not recorded.
