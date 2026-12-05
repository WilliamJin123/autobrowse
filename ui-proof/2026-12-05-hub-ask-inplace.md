---
title: Queue rows held on a question are answered in place (List and Focus); the reason shows once
covers:
  - assets/live-view/hub.html f3804b862cb82b15638286e173edb0a01cbe13b7
---

## Precedent

PT-10: Linear's list with an issue open in place. The open row keeps its head; the detail holds the full text and the action. Focus follows Linear's triage: one item at a time, keys to act, Up next on the side.

## States

| State | Shot |
|---|---|
| ask-row: a held row open, text question, reason once in purple, "Answer for 4 postings", Skip, fields | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-light/ask-row.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-dark/ask-row.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-light/ask-row.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-dark/ask-row.png |
| ask-sel: a select question open, first option picked (grey fill, purple number) | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-light/ask-sel.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-dark/ask-sel.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-light/ask-sel.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-dark/ask-sel.png |
| ask-focus: Focus, question 1 of 2, Up next wraps to 2 lines | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-light/ask-focus.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-dark/ask-focus.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-light/ask-focus.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-dark/ask-focus.png |
| ask-focus2: Focus after Skip, question 2 of 2 | /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-light/ask-focus2.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/1280-dark/ask-focus2.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-light/ask-focus2.png /Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/390-dark/ask-focus2.png |

## Transitions

- Shut to open: the head's reason fades out (opacity, 150 ms, the existing `.qr .ql` ease-out); the detail shows it in full. At 390 the reason's third line collapses with the open (MO-4 exception: it moves with the detail's own layout change, so a separate motion would fight it).
- Option pick: background and number color ease 150 ms (existing `.qao` transition).
- Focus Skip: the progress hairline sweeps (transform, 300 ms, unchanged).
No new keyframes or layout-property animation; no separate animation review run.

## Checks

box-fit: 0 findings in all 16 shots. tells: 24 FAIL, the same set as HEAD (no new FAIL from this change). test/hub-queues.test.ts: 39 of 39 pass, with the new test "a queue row held on a question: answered in place, its reason once (purple) when open, the button names the postings".

## Review

/Users/williamjin/Pictures/ui-proof/autobrowse/hub-ask-inplace/review.md. First pass Fail: the picked option had a purple tint. Fixed: neutral grey fill, only the number purple. Also fixed: dark textarea edge and placeholder, Up next cut to one line. Pushed back: Tier and Site repeat in the open fields (pre-existing, Linear does the same); the 2 px purple progress hairline (an accent, not a fill); the disabled Answer button (its disabled state); Skip and Back as text in Focus (pre-existing footer). Confirm pass: Pass.

## Not checked

Hover, focus ring, send failure and loading states were not shot (the unit tests cover send and failure). Not run in WKWebView.
