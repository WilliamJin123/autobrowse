---
title: Small hub panes draw at 1x
covers:
  - assets/live-view/viewer.html 2cbbe2f5987d77d9cb17ec46f74d6518bd1216f1
---

## Precedent

- No new UI. The 12-11 viewer proof stands. A hub pane that is not the main Focus pane and is under 900 CSS px wide draws its canvas and asks its run for frames at 1x, not the screen's 2x (WA-1683). Each such pane keeps a quarter of the canvas and frame pixels.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Focus: main pane at 2x, strip panes at 1x | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-light-focus.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-dark-focus.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-light-focus.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-dark-focus.png |
| Grid: every tile under 900 px at 1x | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-light-grid.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-dark-grid.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-light-grid.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-dark-grid.png |
| Back to Focus: the main pane is 2x again | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-light-focus-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-dark-focus-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-light-focus-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-dark-focus-back.png |

## Worst case

- 390 wide, Grid: tiles of 154 px draw 154x? canvas px (1x). Main pane at 390 Focus: 318 px draws 636 px (2x). Shots: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-light-grid.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/390-dark-grid.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-light-grid.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/1280-dark-grid.png.

## Transitions

- Focus to Grid to Focus: the viewer re-sizes when `main` changes (the embed message), so the ratio follows the pane at once. Canvas px per pane, read from each viewer: Focus 1280: main 752 -> 1504, strip 220 -> 220; Grid 1280: 594 -> 594, 360 -> 360; back: 752 -> 1504.

## Checks

box-fit: 0 overflows (no new text or box). tells: 0 (no new copy).

Chromium (Playwright) at device scale 2, hub harness `?f=real&rows=mix&view=real`. Playwright's WebKit build drops every hub message in a loaded viewer (`e.source !== parent`); a real WKWebView fixture passes the same check, so the live hub gets them.

## Not checked

- Sharpness of real page text in a 1x tile on a Retina screen: softer than 2x, by design (William's yes, 12-14).
- The memory saved in the live hub: canvases live in the GPU process, which the WebContent footprint does not count. Per 520x385 pane: about 2.4 MB of canvas, and frames with a quarter of the pixels.

## Review

Report: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-sharp/review.md (Sonnet, fresh context): Approve. Every ratio change re-runs layout and sends a fresh cap; pointer and overlay math is in CSS px. Left: a display change alone (2x to 1x screen) fires no resize, which predates this change.
