---
title: Frames decode in WASM
covers:
  - assets/live-view/viewer.html 07bf07ae9574a221264206781a404031b0445719
---

## Precedent

- No visible change; the precedent of the 12-11 viewer proof stands. The data: URL decode (12-13 morning) kept each decoded frame in WebKit, so frames now decode in WASM (mozjpeg, `@jsquash/jpeg`) to ImageData.

## States

| State | Shots (390 light, 390 dark, 1280 light, 1280 dark) |
|---|---|
| Pane on screen, frames drawn | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-light-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-dark-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-light-on.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-dark-on.png |
| Pane hidden: canvas 0x0, the last frame as a Blob URL still | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-light-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-dark-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-light-hidden.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-dark-hidden.png |
| Back on screen | /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-dark-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-dark-back.png |

## Worst case

- Hide, then show at 390 wide: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/390-dark-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-light-back.png /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/1280-dark-back.png. Back matches On: red mark top right, blue bottom left, same place.

## Transitions

- No change. Hide and show work as before; only the decode path and the still's URL changed.

## Checks

box-fit: 0 overflows (no new text or box). tells: 0 (no new copy).

WebKit (Playwright) shots, the viewer framed as a hub pane: on gives a drawn canvas; hidden gives 0x0 with a `blob:` still; back redraws and drops the still. `peers check`: 65 passed (the read-only viewer gets `/x/jpeg.js` and `/x/jpeg.wasm`, not `/x/xterm.js`).

WKWebView repro, 4 panes at 10 frames/s each, a unique frame per send: data: URL 150 → 1,445 MB in 10 min (a new Image per frame and a direct draw leaked the same); WASM 160 → 181 MB over 5 min. CPU with WASM: 14 to 22% of one core at 40 frames/s.

## Not checked

- The real hub over hours: the hub's memory log continues after this commit, on runs started after it.
- A decoder that never loads: the pane stays blank, with one console warning and a retry every 2 s. No visible error state.
- Decode runs on the main thread (about 5 ms per frame). A Worker waits until a pane stutters.
- A hide every frame would make a Blob per hide (~0.5 KB each in Networking); hides follow William's view changes.

## Review

Report: /Users/williamjin/Pictures/ui-proof/autobrowse/viewer-wasm/review.md (Sonnet, fresh context): Approve. Fixed: a failed decoder load now retries at most every 2 s with a new import URL and warns once; a bad `jpeg.wasm` status fails at once; the hub harness serves the decoder; the test checks `jpeg.js` too. Left: the Worker (M1) and a visible decoder-down state (L2), as listed above.
