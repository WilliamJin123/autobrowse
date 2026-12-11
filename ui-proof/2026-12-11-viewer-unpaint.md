---
title: A hidden pane frees its canvas
covers:
  - assets/live-view/viewer.html 1ea0a0c3800400bc0ad067cc197b39c357c50d1c
---

## Precedent

- Safari and Chrome drop the backing store of a hidden tab and redraw it on return. A hub pane does the same: hidden, it keeps only its last JPEG.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Pane on screen | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-light-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-dark-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-light-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-dark-on.png |
| Pane hidden: canvas 0x0, the last frame as a still image | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-light-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-dark-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-light-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-dark-hidden.png |
| Back on screen | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-dark-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-dark-back.png |

## Worst case

- Hide, then show at 390 wide: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/390-dark-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/1280-dark-back.png. Back must match On; the reviewer checked them byte for byte.

## Transitions

- Hide: the canvas goes at once and the still takes its place. Show: the still stays until the server's re-sent frame is drawn, so there is no blank pane.

## Checks

box-fit: 0 overflows (no new text or box; the still fills the stage). tells: 0 (no new copy).

WebKit (Playwright) hide/show test: canvas 1600x938, then 0x0 with the still, then 1600x938 drawn and the still gone; the viewer sent visible true, false, true. Real hub (12-11): a hidden hub held 156 MB of graphics after a forced GC, all pane canvases.

## Not checked

- The fit of the still for a full viewer whose page is smaller than its stage: the still is drawn as contain, centred. Only a hidden pane shows the still, and only the timelapse films it.
- The real hub's memory with the fix over hours: the measurement continues after this commit.

## Review

Report: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-unpaint/review.md (Sonnet, fresh context; verdict Approve). Notes: the repeated hidden test in layout() is folded; the blank gap on return is closed by the still.
