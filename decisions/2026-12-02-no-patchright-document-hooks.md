---
title: "Document scripts and bindings by raw CDP on Chrome; no Playwright trace there"
status: current
date: 2026-12-02
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/doc-scripts.ts, src/browser/page-cdp.ts, src/browser/live-view.ts]
verified: 4f128a6
sources: [how-it-works/document-scripts.md]
---
## Problem

Passkey sign-ins failed on every site: "WebAuthn is not supported on sites with TLS certificate errors" (WA-1525). Cause: once a context holds a patchright init script, binding or trace, patchright serves every document through `Fetch.fulfillRequest`. A fulfilled document has no TLS state (`nextHopProtocol` is empty), so Chrome refuses WebAuthn. Explore, the recorder, page-world `pageInit` and flow traces all set one off.

A second cause hid behind it: Chrome turns off a page's virtual authenticator, for every session, when any page-level CDP session on that page detaches. Eight short helpers opened a page session and detached it. The live view's `paintScale` runs each time the hub opens a run, so the stored keys vanished on the run's next navigation.

## Options

- A. Keep patchright hooks; passkeys stay broken in any run with an observer or trace.
- B. Raw CDP on Chrome: `Page.addScriptToEvaluateOnNewDocument` into our own isolated world, a binding per execution context, per page and per out-of-process frame. Plain Playwright on Firefox and WebKit, which rewrite nothing: picked.
- C. Patch or fork patchright so it does not fulfill documents: a fork to keep on every release; its fulfill path is how it hides init scripts.
- D. Plain Playwright on Chrome: loses patchright's hidden `Runtime.enable`, a known bot tell.

Traces: any Playwright trace on Chrome turns the rewrite on, even with no screenshots or snapshots. No option keeps both.

## Choice

B. `runInEveryDocument(target, {isolated, main?, onReport})` in `src/browser/doc-scripts.ts` is the only door. No `Runtime.enable`: a binding reports only when added to one context id, so it is added at each new context, at `frameNavigated` and at load, with a page-side queue that flushes. A `main` part runs in the page's world (page errors fire only there) and reports through a DOM event to the isolated part. `startTrace` returns false on Chrome: watched flows and recordings keep steps and shots, not `trace.zip`. A GritQL guard bans `addInitScript` and `exposeBinding` outside this file and `live-view.ts`.

Page sessions for plain commands come from `pageCdp(page)` in `src/browser/page-cdp.ts`: one per page, never detached. `scripts/cdp-detach.grit` bans `.detach()`; a browser-level or out-of-process-frame session (safe, probed) takes a `biome-ignore` that names which.

## When to switch

Patchright stops fulfilling documents (check its release notes), or Chrome accepts WebAuthn on a fulfilled document: go back to Playwright's API and turn traces on. A run needs a trace more than passkeys: start it for that run only.
