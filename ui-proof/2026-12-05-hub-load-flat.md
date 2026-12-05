---
title: Load chart: the dashed limit is the limit now, flat, under its tag
covers:
  - assets/live-view/hub.html 59ec333646c9ee1931dd11894063855abc7dce53
---

## Precedent

Grafana and Datadog threshold lines: one flat line at the current value, the same line a drag moves. The Auto band shows the range the limit floats in.

## States

| State | Shot |
|---|---|
| after, This Mac view: one flat dashed line at 30 through the tag; band 25 to 30; legend "Limit now" | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/after-full-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/after-full-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/after-full-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/after-full-light-390.png |
| after, sidebar dock: load limit and memory cap flat | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/after-dock-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/after-dock-light-1280.png |
| drag: the line follows the tag at once | test "a drag on the limit's tag fixes it there" |

## Before

The old code (HEAD before this commit), shot for the bug: the limit was 25 for 20 min, now 30; the line ends at 25 under a "30" tag.
/Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/before-full-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/before-full-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/before-dock-dark-1280.png

## Transitions

| From → to | Motion |
|---|---|
| limit or cap changes (auto step, a pick echoed) | the flat line eases to its new y, 240 ms ease-out (existing `tweenPath`, MO-3) |
| drag | instant, 1:1 with the pointer (MV-20) |

Reduced motion: `tweenPath` sets the path at once.

## Checks

box-fit: not run (element shots of one chart; no layout change). tells: 23 FAIL, the same as HEAD. test/hub-queues.test.ts and test/live-hub.test.ts: 67 of 67 pass. The new check (the line sits at the tag's y after a pick) fails on the old code.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/hub-load-flat/review.md: Pass. Fixed: the dark band was faint (now `--qsel`); the legend now says "Limit now". Kept: the chart no longer draws past limits. That is the trade-off: a past step under a tag for the present read as a bug. Confirm pass (same file): Pass.

## Not checked

Not run in WKWebView. The drag was checked in the test, not by hand.
