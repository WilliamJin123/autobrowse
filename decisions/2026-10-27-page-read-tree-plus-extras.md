---
title: "Page perception: accessibility tree plus missed controls, set-of-marks last"
status: current
date: 2026-10-27
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/extras.ts, src/explore/marks.ts]
verified: 259e14c7
sources: [designs/2026-10-27-explore-gaps.md, designs/2026-10-25-explore-marks.md]
---
## Problem

The accessibility tree misses controls a locator reaches: a clickable div with no role, a closed shadow root. The agent can't act on what it can't see.

## Options

- Own tree from CDP's full AX tree: complete, but a second outline to maintain.
- Hook `addEventListener`: modifies page scripts, detectable.
- `cursor: pointer` elements and closed shadow roots found by locator: picked.

## Choice

AX tree first, then the extras, listed last (their tree position is unknown). Last resort: [set-of-marks](../how-it-works/set-of-marks.md) numbered boxes on a screenshot; a mark resolves to locator hints and `nth`, never a coordinate, so it replays at any viewport. A canvas takes a point click, kept as the element under it plus an offset.

## When to switch

A flow fails on a control inside an iframe the tree misses.
