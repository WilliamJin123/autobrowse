---
title: Done-row answers fold out; a code answer shows as a mono block; " · " between via and note
covers:
  - assets/live-view/hub.html e677eda2698949dc2084336b5f314a58f0c10000
---

## Precedent

PT: GitHub's and Linear's code blocks in a comment (mono, tinted, own scroll). The fold-out follows the hub's own carets (cc-e7b5's change, kept).

## States

| State | Shot |
|---|---|
| Finished row, closed (dark 1280) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-row-dark-1280.png |
| Finished row, closed (light 1280) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-row-light-1280.png |
| Closed, narrow (dark 390) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-row-dark-390.png |
| Closed, narrow (light 390) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-row-light-390.png |
| Open, Answers open, code block (dark 1280) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-open-dark-1280.png |
| Open (light 1280) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-open-light-1280.png |
| Open, narrow (dark 390) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-open-dark-390.png |
| Open, narrow (light 390) | /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-open-light-390.png |

## Worst case

Harness `?f=long`, Next steps, Finished: an OA with a 290-char prompt and a 21-line C++ answer (OA_Q, OA_CODE in test/fixtures/hub-feeds.mjs). Shots: /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-open-dark-1280.png, /Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/oa-open-light-390.png. Long lines wrap with their indent; the block shows whole, no inner scroll. Boxes measured: at 390 the block ends 12 px from the edge.

## Transitions

Answers fold: the caret turns in 150 ms (cc-e7b5). The block has no motion of its own: it is part of the fold's content (MO-4: opens with its parent).

## Checks

box-fit: not run by shoot.mjs (custom Playwright for a state behind clicks); boxes measured by hand, above. tells: 24 FAIL in the whole file, none on the changed lines (old).

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/oa-answers/review.md (Sonnet, shots only). Fixed: clipped lines with no scroll cue (now wraps), code too bright (fg2, weight 400), prompt to code gap (12 px), inner scroll removed after the confirm pass. Push-backs: light fill is the hub's 5% hover tint; repeated "Assessment done", the 390 ellipsis, the 4 px body offset and the Lever swatch are older shared row styles, not this change.

## Not checked

The live app window. A long prose answer with line breaks (pre-wrap, same as the note).
