---
title: Live pages move on every state change (motion probe, WA-1630)
covers:
  - assets/live-view/viewer.html c6087b3b233b6899ac1d62b901f044ce9293ad52
  - assets/live-view/hub.html 4e6d78c61b725315fe2bf6e80c1456ded7b0fa47
---

## Precedent

- William, 12-08: "build a probe, just make sure all the ui is polished and there's not any missing state transition." He picked the port and the needs cross-fade.
- Canon SV-25: play every transition in a browser; flag each change that did not move.
- Values match the pages' own motion: 120–200 ms, ease-out curves already in the file. No new tokens.

## States

| State | Shots |
|---|---|
| Viewer live | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/viewer-live-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/viewer-live-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/viewer-live-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/viewer-live-1280-dark.png |
| Needs bar | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-1280-dark.png |
| Needs words cross-fade (60 ms) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-crossfade-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-crossfade-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-crossfade-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-crossfade-1280-dark.png |
| Needs words swapped | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-swapped-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-swapped-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-swapped-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-swapped-1280-dark.png |
| Needs bar closing, words kept (60 ms) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-closing-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-closing-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-closing-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/needs-closing-1280-dark.png |
| Sign-in pill gliding, one line (80 ms) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-pill-growing-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-pill-growing-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-pill-growing-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-pill-growing-1280-dark.png |
| Signing in | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-1280-dark.png |
| Ended: the pill is gone | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/ended-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/ended-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/ended-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/ended-1280-dark.png |
| Explorer open | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-open-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-open-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-open-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-open-1280-dark.png |
| Explorer shutting, top controls fade back (70 ms) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shutting-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shutting-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shutting-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shutting-1280-dark.png |
| Explorer shut | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shut-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shut-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shut-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/explorer-shut-1280-dark.png |
| Grip held (1280; 390 has no grip) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/grip-held-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/grip-held-1280-dark.png |
| Grip cancel, width easing back (60 ms) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/grip-cancel-easing-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/grip-cancel-easing-1280-dark.png |
| Grip cancelled | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/grip-cancelled-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/grip-cancelled-1280-dark.png |
| Corner held | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/corner-held-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/corner-held-1280-dark.png |
| Corner cancel, panes sweeping back (90 ms) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/corner-cancel-sweeping-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/corner-cancel-sweeping-1280-dark.png |
| Corner cancelled | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/corner-cancelled-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/corner-cancelled-1280-dark.png |
| Rail: grip dragged to hidden | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/rail-grip-hidden-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/rail-grip-hidden-1280-dark.png |
| Rail: cancel, icons slide back in (50 ms) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/rail-cancel-returning-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/rail-cancel-returning-1280-dark.png |
| Rail: cancelled | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/rail-cancelled-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/rail-cancelled-1280-dark.png |
| Big queue (700 jobs), first screen | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-1280-dark.png |
| Big queue, scrolled mid-list (rows built in later frames) | /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-mid-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-mid-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-mid-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-mid-1280-dark.png |

## Worst case

- A long sign-in address at 390: the pill stays one line mid-glide only when it ends on one line; a wrapped address still wraps (whole text shows): /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-pill-growing-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/signing-390-dark.png
- The probe's own paths are the stress set: every transition, mid-motion interrupts, 347 viewer steps and 129 hub steps.
- A big queue: William saw a hang between queues. On this Mac's feeds, Applications (821 rows) built every row in one frame: 140–160 ms. Now the first 40 rows come at once and the rest come 120 per frame; off-screen rows skip layout (`content-visibility: auto`). Measured: largest frame 34 ms cold, 18 ms warm, no long task. All 821 rows arrive in order; a cleared search refills in steps: /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-mid-1280-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/big-queue-mid-390-light.png

## Transitions

- Every transition carries `meta.motion` or `meta.instant`; the probe checks the named motion is the one that played.
- Behaviour change: Esc with the sidebar menu open closes only the menu; a second Esc shuts the flyout.
- Hidden is a rail of width 0: its rows are icons, so hidden → rail slides in icons with no late swap.
- The sidebar strip (`#side::before`) sits at the right edge, `--sidew` wide, and slides by translateX: transform only, no width animation.
- Popovers close on `beforetoggle`, not `toggle` (async), so Esc in a popover goes back to the row in the same frame.

## Checks

Probe (`pnpm probe:motion`, Granule 0.3.14): 476 steps. Viewer 347 steps, no findings. Hub 129 steps. Left: on the rail grip cancel, nav#side and #grip grow from no box (width 0, display:none) and draw nothing; the clip inside slides (shots). A relative-time label ticked (5m→6m) mid-step. Both reported to the Granule session as probe edge cases. A rerun at load 30 drifted on keys.waiting's 150 ms timer (the act came late); the run at load 9 passed that spec. The probe has no hang check yet; it is asked of Granule. Tests: test/hub-machine.test.ts 16 pass; test/hub-queues.test.ts and test/live-hub.test.ts 73 pass (new: a big queue fills in steps, in order). box-fit: not run (no layout change; off-screen rows keep their drawn height). tells: hub 24 FAIL, 164 other; viewer 12 FAIL, 52 other; the same as HEAD, none in the changed lines.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/live-motion/review.md. Fixed from it: none needed in the changed motion. Kept, older than this change: the corner preview letterboxes pane content (corner-held); the current-pane ring is faint in dark; the viewer chrome at 390 clips its address placeholder; explorer-shut at 390 shows the pinned flyout the shoot opened.

## Not checked

- The live app (the harness only).
