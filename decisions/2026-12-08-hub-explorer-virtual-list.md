---
title: "The hub's explorer puts only the rows near the screen in the page (TanStack Virtual, rows in flow)"
status: current
date: 2026-12-08
area: Live view
replaces: []
replaced_by: []
covers: [assets/live-view/hub.html, src/browser/live-machines.ts, test/hub-queues.test.ts, test/live-page-names.test.ts]
verified: HEAD
sources: [designs/2026-12-08-live-state-machines.md]
---
## Problem

William saw hangs between queues (12-08). The app draws the hub in WKWebView (WebKit). There, an inherited-style change on the explorer (inert, visibility) restyles every row node: 790 rows are ~16k nodes, so shut, Esc on a row and a queue switch took 180–220 ms frames. Rows built in steps (da17fa8) measured 18–34 ms, but in Chromium; in WebKit all rows still end up in the page.

## Options

- A. Rows in steps plus `content-visibility: auto`: every row still in the page; WebKit still restyles them. Replaced.
- B. Pages of rows: clicks to reach a row; ⌘F and j/k stop at the page edge.
- C. A virtual list with absolute rows (TanStack's usual pattern): breaks the sticky section heads, the open row's detail under its row and Board's columns.
- D. A virtual list with rows in flow and spacers (`li.qgap`): TanStack `@tanstack/virtual-core` works out the range; the page keeps its layout. Picked (William, 12-08: "Virtual list").

## Choice

D. `vlOf`/`vlPaint` in hub.html; the virtualizer comes in through `liveMachines` (the inlined bundle). The open row, the focused row and a row asked for stay in the page: a moved row loses focus, a moved iframe reloads (WebKit has no `moveBefore`). Fixed size estimates per kind; `overflow-anchor: none`; a paint puts back a scroll WebKit clamped while the content was short. Cost: ⌘F finds only rows in the page (the explorer's own search finds all). Measured: ~600 nodes, WebKit 30–75 ms input to frame (floor ~35 ms at that load), Chromium 17 ms. test/hub-queues.test.ts caps `#xp` at 2000 nodes for 700 rows.

## When to switch

WebKit ships `moveBefore` and cheap inherited-style changes on large subtrees: rows in the page could come back for ⌘F. A queue past ~50k rows: the spacer heights and `xpOrder` scans need a windowed index.
