---
title: "Raw CDP document scripts on Chrome: passkeys work; no trace there"
status: current
date: 2026-12-02
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/doc-scripts.ts, src/browser/page-cdp.ts, src/browser/live-view.ts]
verified: 259e14c7
sources: [how-it-works/document-scripts.md]
---
## Problem

Passkeys failed on every site (WA-1525): any patchright init script, binding or trace makes it serve documents by `Fetch.fulfillRequest`, which drops TLS state, so Chrome refuses WebAuthn. Also, detaching any page-level CDP session turns off the page's virtual authenticator, and eight helpers (the live view's `paintScale` among them) did.

## Options

- A. Keep patchright hooks; passkeys stay broken in any run with an observer or trace.
- B. Raw CDP on Chrome: our own isolated world and a binding per context; plain Playwright on Firefox and WebKit. (picked)
- C. Patch or fork patchright so it does not fulfill documents: a fork to keep on every release; its fulfill path is how it hides init scripts.
- D. Plain Playwright on Chrome: loses patchright's hidden `Runtime.enable`, a known bot tell.


## Choice

B. `runInEveryDocument(target, {isolated, main?, onReport})` in `src/browser/doc-scripts.ts` is the only door, the live view's own world aside ([document scripts](../how-it-works/document-scripts.md)): an isolated world per document, a binding per context, no `Runtime.enable`. `startTrace` returns false on Chrome, since any trace turns the rewrite on: flows keep steps and shots, not `trace.zip`. `pageCdp(page)` in `src/browser/page-cdp.ts` gives one session per page, never detached. GritQL guards ban `addInitScript`, `exposeBinding` and `.detach()` elsewhere.

## When to switch

Patchright stops fulfilling documents (check its release notes), or Chrome accepts WebAuthn on a fulfilled document: go back to Playwright's API and turn traces on. A run needs a trace more than passkeys: start it for that run only.
