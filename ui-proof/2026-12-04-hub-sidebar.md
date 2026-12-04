---
title: Hub redesign slices 1 and 2: black and white tokens, the sidebar with This Mac, sessions, topics, footer
covers:
  - assets/live-view/hub.html 7d34832d41bc926e5486c3e96716e6ef5a2c93f8
---

## Precedent

Source 1 is the approved mockup: artifact d4f547e9 (Main, Controls) and 7187f27f, rendered at scratchpad mock/out/Main-*.png and Controls-*.png. PT-3 (Notion sidebar fill rows) for the tree, PT-35 (Linear inbox rows) for the session rows. Shots: scratchpad prec/notion-sidebar.png, prec/linear-inbox.png. Spec and state table: designs/2026-12-04-hub-redesign.md (WA-1578).

## States

All shots are in ~/Pictures/ui-proof/autobrowse/hub-sidebar/ as `<state>-<dark|light>-<1280|390>.png` (60 in all). The harness feeds 40 load samples (`hostw=40`), then the fixture's own load.

| State | Shot |
|---|---|
| running | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-running-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-running-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-running-light-390.png |
| runs wait (load over limit) | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-busy-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-busy-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-busy-light-390.png |
| paused by you | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-paused-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-paused-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-paused-light-390.png |
| stopped by you | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-stopped-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-stopped-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-stopped-light-390.png |
| idle host | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-idle-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-idle-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-idle-light-390.png |
| pick sent, not echoed ("Pausing") | ~/Pictures/ui-proof/autobrowse/hub-sidebar/mac-pick-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/mac-pick-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/mac-pick-light-390.png |
| no host feed (no card) | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-nohost-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-nohost-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-nohost-light-390.png |
| no sessions (main view says it) | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-norows-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-norows-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-norows-light-390.png |
| long names | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-long-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-long-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-long-light-390.png |
| many items | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-many-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-many-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-many-light-390.png |
| stale feed | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-stale-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-stale-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-stale-light-390.png |
| unreadable feed | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-bad-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-bad-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-bad-light-390.png |
| row hover (speed, pause) | ~/Pictures/ui-proof/autobrowse/hub-sidebar/row-hover-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/row-hover-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/row-hover-light-390.png |
| folded topic, dot only | ~/Pictures/ui-proof/autobrowse/hub-sidebar/fold-light-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/fold-dark-1280.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/fold-light-390.png |
| rail at 390, peek flyout | ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-running-light-390.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/side-running-dark-390.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/peek-light-390.png ~/Pictures/ui-proof/autobrowse/hub-sidebar/peek-dark-390.png |

mac-pick-*-390 and fold-*-390 show the plain rail: the rail hides the card and the folder heads, so their click step has nothing to click.

## Transitions

Under `page.clock` in test/hub-queues.test.ts (29 pass): the segment pick moves the thumb at once and the word crossfades to "Stopping runs"; the memory release glides to its 0.5 GB step, then sends; the stale word comes past 3 × everySec. CSS motion (thumb slide 200 ms, why line 180 ms, sparkline path tween 240 ms, folder caret 200 ms) shows only as end states in shots. Not watched frame by frame.

## Checks

box-fit: 0 findings over 16 shoot.mjs shots (typical, long, busy, many+stopped; light, dark; 390, 1280), 0 console errors. tells: 21 FAIL, down from 22 before slice 2. All 21 are from before, or false alarms (listed in 2026-12-04-hub-redo.md): token values flagged as literals, the `#000` masks, the `#fff` thumb and switch knob, opacity-only disabled on old buttons, two sticky heads in different scrollers, the `.hl` icon swap and `.qdot` (hidden until the script marks them), the pane `<img>` that gets its src from the row. Slice 2 added two shadow literals; both moved into the `--knob` token.

## Review

First pass: /private/tmp/claude-502/-Users-williamjin-Documents-personal-portfolio/972e4f57-4dea-4237-8154-8e78942057f5/scratchpad/review-hub-sidebar.md. 0 Blockers, 5 Majors, 8 Minors. Fixed: the load line has history and the caption follows the state (paused, stopped, over the limit); the memory slider has one thumb, and its fill is the memory in use; the count column has one right edge; "Not watched" rows show the run type, not the group's word again. Pushed back:
- Long names cut with an ellipsis: kept. Rows stay one line, as in Linear; the tooltip and the pane header carry the name. Same call as the hub redo proof.
- Stale and bad feed not in the card: the stale and bad fixtures break the careers feeds, not the host. The host's stale word ("Stale since hh:mm", mute dot) is covered by the test "goes stale past 3 × everySec".
- Topics cut at the footer: the list scrolls under a fade mask; the real window is taller than the 820 px shot.
- Status dot pale: the running dot breathes (opacity), so a still catches it mid-fade.
- Same icon for Answers and Queue, names unlike the mockup: they come from the feed data. Logos and icons are slice 7.
- Mid-dot step line ("2× · Step 3 of 7 · Contact details"): the mockup's own form.
- Folded topic shows a dot, not a caret: the owner's rule ("Folded folder: dot only"). The caret shows on hover and folded.
- Rail shows no host state: noted for a follow-up (a dot on the rail's app icon). Peek shows the card.

Confirm pass: /private/tmp/claude-502/-Users-williamjin-Documents-personal-portfolio/972e4f57-4dea-4237-8154-8e78942057f5/scratchpad/review-hub-sidebar-confirm.md. 4 fixed, 9 open as above; 1 new Major: "Stopped by you" while the list still shows 3 running. This is the harness: its rows are fixed and do not react to a pick. In the app, Stop ends the runs. The paused and stopped caption it flagged as open is fixed after it (shots retaken). New Minors: the long pane header cut by a fade (by design, `.ph .nm.cut`), two filled rows in peek (the open row and the hover row), and the memory label in stopped and idle ("No cap", or the cap alone when the feed has no memory in use). All kept.

Final check (same confirm file, "## Final check"): captions follow the state in all five states. Open were N1 (kept, as above), N2 and the Queue row cut by the footer. Fixed after it: the memory caption follows the cap ("Runs start at any memory use." with no cap); the load captions are one line ("Runs finish. No new runs start.", "Runs end. Jobs return to the queue.", "Load 27 is over 20. New runs wait."), so the Queue row fits at 1280 in paused, stopped, busy and pausing. All shots retaken. Recheck (same confirm file, "## Recheck"): Pass. N2 and the Queue row are fixed, and N1 is kept. One Minor stays: the pale "No cap" thumb in light (CR-18), for slice 3.

## Not checked

The native window in the real app (hub_mac.rs `quit` builds; not run). Motion frame by frame. A host feed that goes stale, in a shot (test only). A real careers feed: fixtures only.
