---
title: Board cards no longer clip or overlap in WKWebView (queue rows drop content-visibility)
covers:
  - assets/live-view/hub.html fd187b6034748e60fcd687f725363489e7ec90fe
---

## Precedent

PT-10: Linear's board. A card grows to fit its lines. No change to the look.

## Cause

`.qr` had `content-visibility:auto; contain-intrinsic-size:auto 40px`. In WebKit (the hub runs in WKWebView) Board cards kept the 40 px size remembered from List mode. Paint containment clipped the third line, and the next card drew over it. Chromium did not show it. The fix removes both properties. A queue holds a few hundred rows at most, so the render saving was small.

## States

| State | Shot |
|---|---|
| before, WebKit, Board grouped by Site: cards stuck at 58 px | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-board-clip/before-webkit-dark-1280.png |
| Board grouped by Site, 3-line held cards (purple reason) | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-board-clip/q-board-group-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-board-clip/q-board-group-dark-1280.png |
| same, narrow | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-board-clip/q-board-group-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-board-clip/q-board-group-dark-390.png |

No state changes beyond the fix (SV-6).

## Transitions

No motion changed. List to Board and back play as before: the views control slides its thumb, and the rows re-lay without animation (MO-4 exception, kept from v3).

## Checks

- Box-fit: the WebKit overlap check (each card's lines end inside it; the next card starts below it) before: 16 cards failed; after: 0 at 390 and 1280, light and dark, top and after a scroll of each column.
- Test: test/hub-queues.test.ts "Board by a column: tall held cards keep every line inside the card" runs in WebKit. It fails before the fix and passes after. The file passes 38 of 38.
- Tells: CSS removal only, no new forms.
- Motion: none changed.

## Review

Fresh-eye review (Sonnet): /Users/williamjin/Pictures/ui-proof/autobrowse/hub-board-clip/review.md. Verdict: Pass. Low notes, none from this change: the 4th column's age is cut at the viewport edge (the board scrolls sideways), postings with no logo leave an empty mark slot, and a one-line card's age sits a few px under the title baseline.

## Not checked

- The live WKWebView app itself. The shots come from Playwright WebKit, which showed the same clip as the user's screenshot before the fix.
