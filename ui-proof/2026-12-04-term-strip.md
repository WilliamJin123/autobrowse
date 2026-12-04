---
title: Claude strip shows one clean line
covers:
  - assets/live-view/viewer.html f2fff5304d477320c6b25e57c4da7ecfb56f0925
---

## Precedent

VS Code's status bar: one line, cut with an ellipsis, the full text in the tooltip. The strip already had the tooltip (`stripDraw` title).

## States

| State | Shot |
|---|---|
| long message, wide pane (800) | /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-long-800-light.png, /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-long-800-dark.png |
| long message, narrow pane (390) | /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-long-390-light.png, /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-long-390-dark.png |
| short status line (800) | /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-short-800-light.png, /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-short-800-dark.png |
| short status line (390) | /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-short-390-light.png, /Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/strip-short-390-dark.png |

The viewer sets its own look, so the "light" shots render dark too. Starting, ended and working: no state changes (`stripDraw` is the same).

## Transitions

No state changes. The text swaps at once, as before (a poll tick; a fade on each tick would flicker).

## Checks

box-fit: 0. The span is 16 px high in a 46 px strip, cut at 299 px (390, no ⌘J hint under 480 px) and 667 px (800) with an ellipsis. tells: 12 FAIL, the same 12 as HEAD; none on these lines.
Tests: test/live-term.test.ts 17 pass, with a new case for a wrapped line plus the peers band.

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/term-strip/review.md. Verdict Fix, 3 items:
- Fixed: the terminal's leading glyph (`⏺`, `✻`) read as a second dot. `stripLines` drops it.
- Fixed: at 390 the cut came too early. The ⌘J hint hides under 480 px.
- Pushed back: mute the message. The message is the strip's content; the label is already 600 weight.

## Not checked

A live Claude pane in the hub: no tmux session ran on this Mac during the check. The unit fixtures are real `capture-pane` text.
