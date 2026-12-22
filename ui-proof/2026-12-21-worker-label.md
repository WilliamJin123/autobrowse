---
title: A worker's run reads "Worker" (was "Desk run")
covers:
  - assets/live-view/hub.html 512f4dd32ad9f4d42a8e3c17b960a11c7a5c17c1
---

## Precedent

None needed: one word in the hub's own list of run kinds.

## States

| State | Shot |
|---|---|
| Worker row, not watched (dark 1280) | /Users/williamjin/Pictures/ui-proof/autobrowse/worker-label/label-dark-1280.png |
| Worker row, not watched (light 1280) | /Users/williamjin/Pictures/ui-proof/autobrowse/worker-label/label-light-1280.png |
| Narrow (dark 390) | /Users/williamjin/Pictures/ui-proof/autobrowse/worker-label/label-dark-390.png |
| Narrow (light 390) | /Users/williamjin/Pictures/ui-proof/autobrowse/worker-label/label-light-390.png |

## Worst case

None: a fixed word. "Worker run" measured 62 px in a 59 px column, so the label is "Worker" (fits, 59/59).

## Transitions

None changed.

## Checks

box-fit: the step measures 59/59 at 1280, dark and light; hidden at 390. tells: 24 FAIL, all on lines this change did not touch.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/worker-label/review.md

Findings and answers:
1. At 1280, dark and light: readable, whole, aligned with its neighbours.
2. At 390 the sidebar is an icon rail, so the word does not show.
3. "Worker" may be new to a first-time user: kept, it is the name the CLI and docs use.

## Not checked

- A real worker run in the installed hub app.
