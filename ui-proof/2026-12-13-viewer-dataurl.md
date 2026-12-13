---
title: Frames decode without a Blob
covers:
  - assets/live-view/viewer.html 860aca53023ad8a84c8ec73acdc51b612083f6f9
---

## Precedent

- No visible change; the precedent of the 12-11 viewer proof stands. WebKit keeps every Blob in a registry in its Networking process, so the viewer now decodes each JPEG through one reused image fed a data: URL.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Pane on screen, frames drawn | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-light-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-dark-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-light-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-dark-on.png |
| Pane hidden: canvas 0x0, the last frame as a data: still | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-light-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-dark-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-light-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-dark-hidden.png |
| Back on screen | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-dark-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-dark-back.png |

## Worst case

- Hide, then show at 390 wide: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/390-dark-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/1280-dark-back.png. Back must match On.

## Transitions

- No change. Hide and show work as before; only the decode path and the still's URL changed.

## Checks

box-fit: 0 overflows (no new text or box). tells: 0 (no new copy).

WebKit (Playwright) shots: on gives canvas 390x763 and 1280x763; hidden gives 0x0 with a data: still; back redraws and hides the still. test/live-view.test.ts: 47 passed.

WKWebView repro, 4 panes at 10 frames/s each, 8 min (~18.8k frames): with a Blob per frame, Networking malloc 3 to 13 MB and the page 8 to 48 MB. With the data: URL, both flat (3.1 MB, 7.2 MB). Same stream with no decode: flat.

## Not checked

- The real hub over hours with the fix: the hub's memory log continues after this commit.
- CPU: base64 of a ~60 KB frame per draw; not measured.
- Browsers without `Uint8Array.toBase64` (before Safari 18.2, Chrome 140, Firefox 133) draw no frames. No fallback: all three shipped it by September 2025.

## Review

Report: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-dataurl/review.md (Sonnet, fresh context; verdict Approve). Applied: `blob:` left the page's meta CSP too. Not applied: a `btoa` fallback (see Not checked).
