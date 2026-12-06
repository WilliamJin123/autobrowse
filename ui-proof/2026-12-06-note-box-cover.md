---
title: Viewer drops the panel's page cover when the note box lets go
covers:
  - assets/live-view/viewer.html 6c319a4b1500e72ac69cb8d0242d835109505566
---

## Precedent

- None needed: an input fix, no change to how anything looks.

## States

| State | Shots |
|---|---|
| Viewer, typical session (no visual change: pointer-events only) | /Users/williamjin/Pictures/ui-proof/autobrowse/note-box-cover/viewer-html-k-typical-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/note-box-cover/viewer-html-k-typical-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/note-box-cover/viewer-html-k-typical-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/note-box-cover/viewer-html-k-typical-dark-390.png |

## Worst case

None: the change shows no data; it sets one style on the overlay frame.

## Transitions

- None.

## Checks

- box-fit: 1 finding per shot, a false alarm from before: the fake page's text block in the fixture (`p leaves -24px`), not viewer chrome.
- tells: 12 FAIL and 52 other in viewer.html, all on lines from before; none on the changed lines.

- Bug: a panel `key: true` set the overlay frame to `pointer-events: auto` over the whole page. The viewer ignored `key: false`, so the cover stayed until the frame lost focus. Wheel and clicks then went to the panel, not the page.
- Fix: `key: false` clears ovKey and sets `pointer-events: none`. The next move over the panel's box sets it back to auto.
- test/live-view.test.ts "gives the page the pointer back when the panel's note box lets go": passes with the fix, fails without it ("expected 'auto' to be 'none'").

## Review

- /Users/williamjin/Pictures/ui-proof/autobrowse/note-box-cover/review.md (Pass; no subagent, no visual change)

## Not checked

- Not checked in the native hub app by hand.
