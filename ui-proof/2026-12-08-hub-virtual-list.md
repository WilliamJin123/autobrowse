---
title: The explorer puts only the rows near the screen in the page (virtual list, WA-1639)
covers:
  - assets/live-view/hub.html 79277ebddf29e3adab1f723a1796f2f92cf27c4c
---

## Precedent

- William, 12-08: "did u fix rendering for autobrowse live? still a little slow make sure its good". He picked "Virtual list" over "Keep steps, patch" and "First 100 + Show more".
- Linear's issue list and the Notion database list: rows in flow under sticky group heads; only the rows near the screen exist; a scroll never jumps.
- No new look: rows, heads and Board columns keep their CSS. Shot in WebKit, the engine the app uses.

## States

| State | Shots |
|---|---|
| Big queue (600 jobs), top | /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/first-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/first-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/first-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/first-1280-dark.png |
| Scrolled mid-list | /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/mid-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/mid-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/mid-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/mid-1280-dark.png |
| Scrolled to the end | /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/end-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/end-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/end-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/end-1280-dark.png |
| Open row, scrolled to the end and back: still open | /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/open-row-back-390-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/open-row-back-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/open-row-back-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/open-row-back-1280-dark.png |
| Search, scrolled to its end (1280; 390 folds search into a button) | /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/search-end-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/search-end-1280-dark.png |
| Board, each column scrolled mid (1280) | /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/board-mid-1280-light.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/board-mid-1280-dark.png |

## Worst case

- This Mac's real feeds (`f=real`): Applications, 790 rows in Held and In line. Scroll set to 3000, 9000, 20000, 40000, the max and 1e6, and a wheel to the end: every point down the list hits a row or a head, never a spacer; the scroll holds at the end. Same in WebKit and Chromium.
- At 390, question rows wrap to ~90 px (estimate 71): they are measured and the rows under them sit right: /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/mid-390-dark.png /Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/first-390-light.png
- ↑↓ 60 rows past the first screen and back: focus stays on a row each step.

## Transitions

- A row new to the feed fades in (`@starting-style` on `.qr.fresh`); a row scrolled into view does not fade.
- The open and focused rows never move in the page: an open row's live frame does not reload and focus is not lost.
- No new motion. The explorer's open, shut and queue switch motion is unchanged; the motion probe's `hub big queue` spec opens and shuts it on 700 jobs.

## Checks

Timing (790 rows, input to frame): WebKit 23–75 ms, worst frame 35–77 ms (was 180–220 ms); Chromium 6–31 ms, frames 17 ms. Nodes in `#xp`: ~600 (was ~16k). Probe (`motion-probe.ts hub`, Granule 0.3.19): 115 steps; `hub big queue` clean, no hang (HEAD's hub.html: a 70 ms long task, 1145 findings). Left, older than this change: the overlay keys timer at Esc (HEAD reports the same step as SLOW, this run as DRIFT); one of three runs flagged STILL on the rail's grip-cancel path, the WA-1630 edge case, and the next run was clean. Tests: test/hub-queues.test.ts 45 pass (big queue rewritten: under 60 rows, under 2000 nodes, order at the top and the end); test/live-page-names.test.ts new, fails on a top-level name declared twice. box-fit: 0 of 25 controls at 1280, 0 of 11 at 390, both looks. tells: 24 FAIL, 164 other, the same as HEAD, none in the changed lines.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/virtual-list/review.md: 0 breaks, 2 polish, both older than this change: the open row's detail keeps ~25 px under its button (`.xd` padding); a "Co 1" search shows rows that match on a field the row does not show.

## Not checked

- The installed app (WKWebView in the wry host). WebKit through Playwright is the same engine, not the same build.
- ⌘F in the app: it finds only rows in the page; the explorer's own search finds all.
