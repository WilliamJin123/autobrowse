---
title: A grade shows as a metal icon, not a letter
covers:
  - assets/live-view/hub.html 5f6f68b37826eef5e3a2fdb7a555271d173cb5d2
---

## Precedent

- Linear's priority mark: one small icon in a fixed column, its shape and its colour both differ, the word only in the open row and the menus. Gold star, silver cut gem, bronze hexagon. A, B and C stay in the feed only.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| List | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-typical-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-typical-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-typical-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-typical-dark-1280.png |
| Open row: icon and word | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/open-typical-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/open-typical-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/open-typical-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/open-typical-dark-1280.png |
| Grouped by grade: best first | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/grouped-typical-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/grouped-typical-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/grouped-typical-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/grouped-typical-dark-1280.png |
| One item | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-one-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-one-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-one-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-one-dark-1280.png |
| Empty | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-empty-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-empty-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-empty-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-empty-dark-1280.png |
| Gold view on, its filter chip | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/filtered-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/filtered-dark-1280.png |
| Filter menu | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/menu-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/menu-dark-1280.png |
| Icons close up | /Users/williamjin/Pictures/ui-proof/autobrowse/grades/icons.png |

## Worst case

1,000 rows, an unknown grade (plain text), a missing grade (empty cell): /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-worst-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/list-worst-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/grouped-worst-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/grouped-worst-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/open-worst-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/grades/open-worst-dark-390.png

## Transitions

- A look change eases the facet shades over 200 ms, under the window's crossfade.
- A changed grade swaps its icon at once: it changes only when the feed regrades a posting, not from an act on screen.

## Checks

box-fit: 0 grade cells overflow in any shot. tells: 24 FAIL, the same count as before the change; none on these lines. Tests: hub-queues and live-hub, 75 pass.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/grades/review.md

## Not checked

- The 200 ms ease was not watched frame by frame.
