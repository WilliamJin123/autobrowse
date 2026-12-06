---
title: One row view for every queue; Finished on every feed; Board groups by short cause
covers:
  - assets/live-view/hub.html 05702fe65ea0b735e4b1e44cc5876b625ba97410
---

## Precedent

- Linear issue list and board (PT lines in set patterns): one row shape for every view, tabs for saved views, a board column per state.

## States

| State | Shots |
|---|---|
| Failed, List: short cause in italics | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-list-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-list-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-list-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-list-dark-390.png |
| Failed, Board: one group per cause, count muted at right | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-board-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-board-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-board-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-board-dark-390.png |
| With reviewer: status text muted, warn icon in accent | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/reviewer-list-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/reviewer-list-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/reviewer-list-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/reviewer-list-dark-390.png |
| High-prio (mail feed, no columns): same rows, initials | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/highprio-list-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/highprio-list-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/highprio-list-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/highprio-list-dark-390.png |
| Applications, Finished | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/apps-fin-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/apps-fin-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/apps-fin-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/apps-fin-dark-390.png |
| Failed, Finished (retried rows) | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-fin-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-fin-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-fin-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-fin-dark-390.png |

## Worst case

Real feeds (f=real), the worst data this Mac has: /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-list-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/apps-fin-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/reviewer-list-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/highprio-list-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/failed-board-light-390.png. 100 Finished rows, 3-line wraps at 390, long Goldman roles, feeds with no logos or columns. Finished with 0 rows is covered by test "a queue with only finished jobs" (tab stays on, chip says Finished).

## Transitions

- No new motion. List and Board crossfade as before.

## Checks

- box-fit: 0 findings on 24 shots (shoot.mjs).
- tells: 24 FAIL, 164 other on the whole file, the same count as before this change; none on changed lines.
- test/hub-queues and live-hub: 72 of 72 pass.

## Review

- /Users/williamjin/Pictures/ui-proof/autobrowse/hub-one-view/review.md (Sonnet, Fail; confirm pass Fail on N1 and N4; N4 fixed, N1 answered, self-check Pass). Fixed: purple status text (#1), raw errors (#2, careers failWhy), count before cause (#3), tier cut on Finished (#7, careers logs review), shots from one moment (#6). Kept: one-section header (#5) and the filter chip (#9) match List; "Sent" names the outcome (#8); 390 tabs live in the title menu (#11); truncation (#12) is from before.

## Not checked

- Hover and open states of the new board group layout. The Mac app's WebKit (shots are Chromium).
