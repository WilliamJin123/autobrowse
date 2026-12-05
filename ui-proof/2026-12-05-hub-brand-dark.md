---
title: Sidebar brand mark follows the look (white lines in dark)
covers:
  - assets/live-view/hub.html 38e83fdae09d1a802b42ad8a56dc54a99a769d38
---

## Precedent

Owner, 12-05: "in dark mode the autobrowse logo should be the dark one (white lines)". The assets are assets/brand/autobrowse-mark-light.svg and autobrowse-mark-dark.svg.

## Change

`#brand` held a light-only PNG (black lines). It now uses the page's `#mark` symbol, the same mark as the empty state and the keys sheet. Lines take `currentColor` (`--fg`), the fill takes `--mkf`, and the cursor rays take `--mkt`. Dark mode gives white lines on a dark fill, as in autobrowse-mark-dark.svg.

## States

| State | Shot |
|---|---|
| sidebar, light and dark, 1280 | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-brand-dark/1280-light/side.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-brand-dark/1280-dark/side.png |
| rail | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-brand-dark/1280-light/rail.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-brand-dark/1280-dark/rail.png |
| narrow | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-brand-dark/390-light/side.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-brand-dark/390-dark/side.png |
| zoom, light over dark | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-brand-dark/zoom.png |

No state changes beyond the mark (SV-6).

## Transitions

A look switch changes the mark's colours with the rest of the page tokens (no new motion).

## Checks

- Box-fit: 0 findings in all 8 shots.
- Tells: 23 FAIL, the same as before this change (all from earlier work; none on the brand lines).
- Motion: none changed.

## Review

Fresh-eye review (Sonnet): ~/Pictures/ui-proof/autobrowse/hub-brand-dark/review.md. Verdict Pass, no faults. Note: accent rays faint at 1x, as in the asset.

## Not checked

The Mac app icon and Dock tile (AppIcon.icns) do not follow the look.
