---
title: Recorder gets a real-time clip
covers:
  - assets/live-view/hub.html 146dd756020c706a96687f95a68e744a7848482b
---

## Precedent

- macOS ⌘⇧5: one popover holds both record kinds and their options. The recorder panel keeps its layout (WA-1566) and adds a Clip section.
- PT-31: an active control takes a tint. The Stop button is red-tinted while it records; no stripe, no pulse.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Timelapse off, clip idle | /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-light-off.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-dark-off.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-light-off.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-dark-off.png |
| Clip recording, last clip saved | /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-light-clip.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-dark-clip.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-light-clip.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-dark-clip.png |
| Timelapse on with a roll error | /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-light-err.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-dark-err.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-light-err.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-dark-err.png |

## Worst case

- The error line and the Last clip row together, at 390 wide: /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-light-err.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/390-dark-err.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-light-err.png /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/1280-dark-err.png. File names are fixed length (`Clip YYYY-MM-DD HH.MM.SS.mp4`) and fit one line at 292 px.

## Transitions

- Record: the button turns to Stop with a red tint at once; the clock ticks once a second, only while the panel is open. No motion: the panel is in every recorded frame.

## Checks

box-fit: no overflow in the panel (scrollWidth check). tells: the two new hints are short plain lines. Tests: native cargo test (13) pass, including a_clip_is_never_saved_on and clip_frames_follow_the_clock.

## Not checked

- The real hub window on screen during a clip: the 12-11 test ran a scratch hub with no window (William was using the screen). The video timing was checked; the panel in a live window was shot through the harness only.

## Review

Report: /Users/williamjin/Pictures/ui-proof/autobrowse/recorder-clip/review.md (Sonnet, fresh context; first verdict Block on 1, 2, 5, 4; Recheck: Approve).

- 1 Size scope: fixed, the label reads "Size, both modes".
- 2 Recording state: fixed, the hint reads "Recording. Stops by itself at 5:00. A change applies to the next clip."
- 4 Stop contrast: not changed. #ff6369 on its 14% tint over the dark panel is about 6:1, not 3.5:1.
- 5 Error tint: not changed. `--over` is the panel's error colour since WA-1566; out of scope here.
- 3, 6, 7, 8, 9: the timelapse rows and the value rows are as before (WA-1566); clip file names are fixed length and fit.
