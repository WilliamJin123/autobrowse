---
title: A job's helper browsers nest under its run in the hub sidebar
covers:
  - assets/live-view/hub.html 46f54abed3fcc04993a5cd2418a6d95f4c0035d0
---

## Precedent

- The row's own tab-popup lines (fillTabs): one marker column, the child's text on the parent's text edge. Linear's sidebar nested items: a child line under its parent, no extra indent level.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| One browser per job (as before) | /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-one-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-one-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-one-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-one-dark-1280.png |
| Job plus one helper | /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-helper-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-helper-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-helper-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-helper-dark-1280.png |
| Job plus one helper, parent at rest | /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-helper-rest-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-helper-rest-dark-1280.png |
| Job plus two helpers | /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-two-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-two-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-two-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-two-dark-1280.png |
| Helper closed: "Done: outlook@uw" | /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-done-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-done-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-done-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-done-dark-1280.png |
| Parent ended: leftover helper | /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-orphan-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-orphan-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-orphan-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-orphan-dark-1280.png |
| No job ref: top level | /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-noref-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-noref-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-noref-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-noref-dark-1280.png |

390 shows the rail (the hub's narrow mode): child lines hide there, the same as tab lines.

## Worst case

Long helper site (ellipsis), a helper that needs you (wraps, accent), a non-Latin site, a helper not watched, a parent that needs you: /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-worst-light-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-worst-dark-390.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-worst-light-1280.png /Users/williamjin/Pictures/ui-proof/autobrowse/helpers/f-typical-rows-worst-dark-1280.png

## Transitions

- Helper arrives: its line fades in (120 ms), rows below slide (240 ms FLIP). Played in Playwright: opacity 0 → 0.16 → 0.85 → 1, next row translateY -29 → 0.
- Helper closes: line fades out (100 ms), rows below slide (200 ms). The parent step swaps to "Done: <site>" (60 ms text swap) and back after 4 s. Played.
- Click on a child line: its pane comes forward; the line takes the on state. Played.
- Parent ends: the existing row exit; the leftover row fades in (@starting-style).

## Checks

box-fit: 0 in all shots. tells: 24 FAIL, all on lines this change did not touch; 2 REFLEX on new lines (6px gap, -4px margin) are the tab box's own values, kept to match. Tests: hub-queues, feed-schema, live-hub: 79 pass. Biome: clean on the 3 changed code files.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/helpers/review.md

Findings and answers:
1. Needs-you text cut on the helper line: fixed, it wraps. The parent row's cut step is the old row design, not this change.
2. Done text cut: fixed in part, the word comes first ("Done: outl…"); the full text is in the tooltip.
3. Long site with no ellipsis: fixed (a class name clash with .ks).
4. "Leftover · Rea…": kept. The word leads; " · " is the row's existing separator (speed uses it too).
5. Parent at rest: shot added; the child still reads as a child.
6. Helper not watched had no word: fixed, its step says "Not watched".

## Not checked

- A real helper in the live hub: no job had a helper open during the build, and the installed app was not reloaded. The env source (JOB_REF in the task agent's shell) was checked; the row in the hub feed was not.
- The parent row's own cut "Needs you" step: the old row design, not this change.
- Reduced motion: the rows' existing fade-only path; not played.
