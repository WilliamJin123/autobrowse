---
title: Hub rows with aligned meta columns, a queue search box, and grid tiles with the viewer's own bars
covers:
  - assets/live-view/hub.html 21f5326fcfc375a4e99576403c1ec1ccb8ef59b4
  - assets/live-view/viewer.html 075b267f29d2b37d71cc3ef8b9dbbf3aedefdb5a
---

## Precedent

- Meta columns: the B prototype (native/hub-cpui). Tier, place and pay are plain text in fixed-width columns, aligned row to row. William: "notice how the cpui does the metadat better?"
- Search: Linear's and GitHub's list search. A small box in the header, `/` focuses it, Esc clears it. ⌘K stays the Filter menu.
- Grid tiles: the Focus view's own viewer bars (viewer.html #strip, #nav), unchanged. William: "just match what already exists". The hub keeps only its max, own-window and close buttons, at the strip's right end.
- Viewer: no "Agent working" pill (William: "unecnessyr atp"). Tab titles use one line with an ellipsis. The + sits right after the last tab, as in Chrome.

## States

| State | Shots |
|---|---|
| List, real feed: tier, place and pay columns | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/list-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/list-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/list-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/list-dark-390.png |
| Search with matches ("toyota robotics") | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/search-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/search-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/search-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/search-dark-390.png |
| Search with no match | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/nomatch-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/nomatch-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/nomatch-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/nomatch-dark-390.png |
| Grid tiles with two long tab titles, wide and narrow tiles | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/grid-light-1440.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/grid-dark-1440.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/grid-light-900.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/grid-dark-900.png |

The harness has a new `view=real` option: each pane loads the real viewer.html with a faked session (`vk`, default typical).

## Worst case

- Queue rows, `?f=worst&host=worst` (RTL company, one-letter name, 7-figure pay, missing pay and age, 1,000 rows): /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/worst-list-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/worst-list-dark-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/worst-list-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/worst-list-dark-390.png
  - Found and fixed: rows with no age shifted their columns right (an empty age cell now holds the place); at 390 a three-view switch pushed Display off the edge (narrow shows one button, never Board).
- Grid tiles, `?rows=mix&view=real&vk=worst` (CJK, emoji and empty tab titles, long URL, long banner): /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/worst-grid-light-900.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/worst-grid-dark-900.png
  - Tabs and buttons hold. The viewer's banner and dialog text are the viewer's own states (WA-1597), not changed here.

## Transitions

- The narrow search box widens from 28 px to 140 px in 200 ms with an ease-out curve. A width change on one header control is cheap.
- No other motion changed.

## Checks

- box-fit: 0 findings in 22 shots (1280 flags are inline spans inside the clipped reason line: false alarms). tells: 36 FAIL, 221 WARN or REFLEX across the two whole files; one FAIL is in this change, the `#xps` width transition, kept: one header control, a transform would stretch it.
- Faults found in the shots and fixed:
  - At 390 the search box pushed Filter and Display off the edge. Now the box is an icon at narrow widths, and the List/Focus switch hides while the box is open.
  - Narrow tiles clipped the second tab under the +. Now tile tabs can shrink to 56 px.
- Review 1 (Fail) faults, fixed:
  - Narrow tiles dropped max and own-window. Now all three show. Up to 480 px the inactive tabs shrink to their icon and the active tab takes the width (min 96 px). Below 320 px the active tab's close, split, pop-out and the "Can edit" text hide.
  - Grid tabs sized to their 56 px minimum: `#tabs` now has a basis of n × 202 px (`--n` from drawTabs). `#newtab` does not shrink.
  - No-match hid the switch's buttons. A search with no rows now keeps the switch as it was.
  - 390 header: the switch is one button to the other view, the crumb keeps 64 px, the open search box is 132 px and the crumb hides. Filter and Display keep their x.
  - Meta columns sat between the name and role lines. Now they sit on the name line.
- William (live): the reason line stops before the tier column (grid area `. l .`).
- Long reasons at 390 now clamp to 3 lines.
- Review 2 (Fail): active tab "Car…" in small tiles, tight reason gap, no way out of no-match. Fixed: the tab rules above, a 24 px gap after the reason, a "Clear search" button (tested).
- Box-fit flags at 1280 are inline spans inside the ellipsis line, clipped by `overflow:hidden`.
- Tests: test/hub-queues.test.ts, test/live-hub.test.ts and test/live-view.test.ts pass, 117 of 117.
  - New test "hub queue search": words, no match, Esc, `/`.
  - Two live-hub tests now use the hub's button strip (⇧-click picks) and check that grid hides the hub's tab.
- ⇧ or ⌘-click on a viewer's bars sends `pick` to the hub, so pane picks still work in grid.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/hub-cols-tiles/review.md

## Not checked

- The installed app was not reloaded. The next run installs these pages.
- The tiles have no live page behind them, so the page area and address text are placeholders.
- At 1440 the focused tile keeps its page aspect and sits mid-height. That is the hub grid layout, not changed here.
