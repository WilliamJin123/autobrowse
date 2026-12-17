---
title: The code popup in the live view
covers:
  - assets/live-view/viewer.html 001e33c873c393d539a3d0d7bfc3da0c4cdc3178
---

## Precedent

- William's pick of three mockups (WA-1775): a square dark terminal beside the panel, in every look. The panel draws it (`src/explore/overlay.ts`); the viewer only routes the pointer and the keyboard.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Open: script and answer beside the panel; over it at 390 | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/390-light-open.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/390-dark-open.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/1280-light-open.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/1280-dark-open.png |
| Closed by a press on the page | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/390-light-closed.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/390-dark-closed.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/1280-light-closed.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/1280-dark-closed.png |

## Worst case

- A 120-line script, a three-line goal and a 60-item answer. Code and answer scroll apart; each fades at its end while more is below. /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/390-light-worst.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/390-dark-worst.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/1280-light-worst.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/1280-dark-worst.png

## Transitions

- Opens in 300 ms with a 6 px blur, closes in 150 ms, follows the panel in 420 ms on the panel's own curve. None of it with reduced motion.

## Checks

box-fit: 0 overflows (every box in the popup, 12 shots). tells: 0 (new words: "Show the code", "Copy the code", "Close", "Running").

Found by the test and fixed: after a press in the panel, the next press on the page was eaten by the panel's frame.

## Not checked

- The live hub in WKWebView. The shots are Chromium with the real viewer, a real session and the real panel.

## Review

Report: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-code-popup/review.md (Sonnet, fresh context): blocked on five faults, all fixed, then Approve.
