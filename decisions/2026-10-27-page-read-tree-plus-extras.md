---
title: The agent reads the accessibility tree, plus controls the tree misses
status: current
date: 2026-10-27
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/extras.ts, src/explore/marks.ts]
verified: b16131a
sources: [designs/2026-10-27-explore-gaps.md, designs/2026-10-25-explore-marks.md]
---
## Problem

The accessibility tree misses controls a locator reaches: a clickable div with no role, a closed shadow root. An agent that cannot see a control cannot act on it.

## Options

- A tree of our own from CDP's full accessibility tree: complete, but a second outline to keep.
- Hooking `addEventListener`: changes the page's own scripts, which a site can detect.
- `cursor: pointer` and closed shadow roots, found by locator (picked).

## Choice

The tree first, then the extras, listed last because their place in the tree is unknown. As a last fallback, set-of-marks draws numbered boxes for a screenshot; a mark resolves to locator hints and `nth`, never to a point, so it replays on another screen size. Canvas apps are out of scope: pixel clicks break the never-press-at-a-point rule.

## When to switch

A flow that fails on a control inside an iframe the tree misses.
