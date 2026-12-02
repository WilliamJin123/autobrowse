---
title: "Document scripts: our code at each document start, with a channel back to Node"
covers: [src/browser/doc-scripts.ts]
verified: 588bea8
---
## In one line

A script runs at the start of every document in a world the page cannot see, and calls a binding to send JSON back to Node, with no `Runtime.enable`.

## The pattern

An init script plus a binding: Playwright's `addInitScript` and `exposeBinding`. Underneath, CDP `Page.addScriptToEvaluateOnNewDocument` and `Runtime.addBinding`. Reference: [CDP Page domain](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-addScriptToEvaluateOnNewDocument).

## How it works here

- Chrome: one CDP session per page, and one per out-of-process frame as it attaches (`newCDPSession(frame)`, deduped by target id).
- The script goes in with `worldName` and `runImmediately`, so it also runs in the open document.
- `Page.createIsolatedWorld` with the same world name returns that script's world. `Runtime.addBinding` with its `executionContextId` reports calls without `Runtime.enable`.
- The binding is added again at `frameNavigated`, DOMContentLoaded and load. Reports made before it exists wait in a queue; a flush call drains it.
- A `main` part runs first, in the page's world. It takes `dispatchEvent` and `CustomEvent` at document start and sends reports as a DOM event to the isolated part.
- Names (world, binding, flag, event) carry a random id per call.
- Firefox and WebKit: plain `addInitScript` plus `exposeBinding`.

## Edge cases

- Patchright's bundled headless build runs isolated scripts only after the main world exists and never in same-process child frames. Chrome for Testing 158 runs both.
- Main-world errors never reach an isolated-world listener: that is why `main` exists.
- Reports can land later than with `exposeBinding`. A caller that gates on state (the recorder's pause) reads it on arrival.
- Never detach a page-level CDP session: Chrome then turns off the page's virtual authenticator. Short commands use `pageCdp` (page-cdp.ts).
- No trace on Chrome: any Playwright trace turns on patchright's document rewrite ([card](../decisions/2026-12-02-no-patchright-document-hooks.md)).

Callers: `pageInit` (page-world.ts), the explore observer and page errors (explore/server.ts), the recorder (recorder/browser.ts). live-view.ts keeps its own per-context binding.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Raw CDP document scripts on Chrome: passkeys work; no trace there](../decisions/2026-12-02-no-patchright-document-hooks.md)
<!-- /used-by -->
