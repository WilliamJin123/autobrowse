---
title: Live viewer runs on a state machine
covers:
  - assets/live-view/viewer.html a2a49ff0aeb260d7c304c8edcc5cc719270eff54
---

## Precedent

- Canon SV-24, SV-25: a part with more than on and off runs on a machine. William picked scope B on 12-08 (WA-1630).
- No look changes. The page keeps its CSS; the machine picks which overlay shows.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Loading | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/loading-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/loading-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/loading-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/loading-1280-dark.png |
| Typical, can edit | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/typical-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/typical-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/typical-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/typical-1280-dark.png |
| Watch only | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/watch-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/watch-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/watch-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/watch-1280-dark.png |
| Needs bar | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/needs-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/needs-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/needs-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/needs-1280-dark.png |
| Accounts list | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/accounts-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/accounts-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/accounts-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/accounts-1280-dark.png |
| Shortcuts sheet | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/sheet-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/sheet-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/sheet-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/sheet-1280-dark.png |
| Page menu | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/menu-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/menu-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/menu-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/menu-1280-dark.png |
| Page dialog over the sheet (the dialog replaces the sheet) | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/dialog-over-sheet-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/dialog-over-sheet-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/dialog-over-sheet-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/dialog-over-sheet-1280-dark.png |
| Session ended | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/ended-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/ended-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/ended-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/ended-1280-dark.png |

## Worst case

- Long tab names, many tabs: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/worst-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/worst-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/worst-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/worst-1280-dark.png

## Transitions

- Behaviour changes: a page dialog or menu replaces a person's overlay (before, the dialog hid under the sheet). An ended session closes the needs bar. Nothing new opens after the end.
- Each transition carries `meta.motion` or `meta.instant`; test/viewer-machine.test.ts fails one with neither.

## Checks

box-fit: not run (no layout change). tells: 12 FAIL, 52 other in the whole file, the same as HEAD; none in the changed lines. Tests: test/viewer-machine.test.ts (298), test/live-view.test.ts (8) pass.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/viewer-machine/review.md. Pass: one overlay at a time; nothing on the ended state; before/after pairs look the same. Its one note (a tint on the keys button in dialog-over-sheet) is hover: the harness clicked that button to open the sheet, and the button has no pressed state.

## Not checked

- The live app (the harness only). The terminal connect flow (not on the machine yet).
