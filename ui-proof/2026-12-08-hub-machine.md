---
title: The hub runs on a state machine
covers:
  - assets/live-view/hub.html 52aa28afe57582d1107ac746b52830da51581c3b
---

## Precedent

- Canon SV-24, SV-25. William picked scope B on 12-08 (WA-1630) and approved the three forbidden pairs.
- No look changes. The machine picks which overlay shows; the CSS is the same.

## States

| State | Shots |
|---|---|
| Rest | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/rest-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/rest-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/rest-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/rest-1280-dark.png |
| Sidebar menu | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/menu-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/menu-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/menu-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/menu-1280-dark.png |
| ⌘/ over the menu: the menu closes, the sheet shows | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/keys-over-menu-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/keys-over-menu-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/keys-over-menu-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/keys-over-menu-1280-dark.png |
| Grip drag, ⌘/ pressed mid-drag: no sheet (1280; 390 has no grip) | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/grip-drag-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/grip-drag-1280-dark.png |
| Pinned flyout (390) | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/flyout-pinned-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/flyout-pinned-390-dark.png |

## Worst case

- Harness `?f=real&rows=mix&view=real` (5 runs, 3 panes, long run names), where every state above was shot: /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/keys-over-menu-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/menu-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/rest-1280-dark.png

## Transitions

- ⌘/ over a popover: the popover closes, then the sheet shows. Before, the menu floated over the sheet.
- ⌘/ or a popover during a drag: nothing until the drop. Before, ⌘/ opened the sheet mid-drag.
- One Esc does one thing (a drag, the sheet, the explorer, the flyout). Before, an Esc that cancelled a corner drag also closed the next one.
- Each transition carries `meta.motion` or `meta.instant`; test/hub-machine.test.ts fails one with neither.

## Checks

box-fit: not run (no layout change). tells: 24 FAIL, 164 other in the whole file, the same as HEAD; none in the changed lines. Tests: test/hub-machine.test.ts (14), hub-queues, live-hub pass. Harness probe: the data-* states for each step, no page errors.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/hub-machine/review.md. Pass: one overlay at a time, no menu with the sheet, no sheet in a grip drag. Notes kept: the sheet's last row at 390 scrolls (CSS not changed here); the 390 menu shot opens from the pinned flyout on purpose; the grip-drag shots show no cue, so the probe logged `data-drag=grip` at that step.

## Not checked

- The live app (the harness only). Esc during a corner drag goes to the focused pane, as before.
