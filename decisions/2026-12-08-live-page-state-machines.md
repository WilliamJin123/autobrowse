---
title: "Live pages run their multi-state parts on XState machines, bundled and inlined"
status: current
date: 2026-12-08
area: Live view
replaces: []
replaced_by: []
covers: [src/browser/viewer-machine.ts, src/browser/hub-machine.ts, assets/live-view/hub.html, src/browser/live-machines.ts, src/browser/live-pages.ts, scripts/gen-live-machines.ts, assets/live-view/machines.js, assets/live-view/viewer.html]
verified: HEAD
sources: [designs/2026-12-08-live-state-machines.md, canon rules/ui-design/ui-design-states.md SV-24 SV-25]
---
## Problem

The viewer and the hub hold each overlay and phase in loose flags (viewer: 11 that pick the cover, the needs bar and the overlay; hub: 8 for the flyout, popovers, sheet, drags and explorer). Nothing stops two overlays at once, an ask left with no answer, or a flag set after the session ended. William picked scope B on 12-08 (WA-1630): a part with more than on and off runs on a machine.

## Options

Where the machines live and how a page gets XState (the hub's abhub scheme answers every path with the hub, CSP `script-src 'unsafe-inline'`; the viewer's server answers only its token):
- A. Machines in `src/` (tested in Node); esbuild bundles them with XState into one IIFE (`assets/live-view/machines.js`, 44 KB); each host inlines it into the page: picked.
- B. Serve `machines.js` by URL: a Rust change to the abhub scheme (a new app binary, a restart, not the in-place Update), and a token-free route on the viewer's server.
- C. Paste the bundle into each HTML by hand: 44 KB of minified code in files peers edit by hand; no stale check.
- D. A build step for the whole page (Vite): the pages stop being plain files the harness serves as is.

## Choice

A. `livePage(name)` (src/browser/live-pages.ts) swaps `<script src="machines.js">` for the inlined bundle; live-view.ts serves it, overlay-host.ts copies and stamps it. The harness serves the tag as is. `pnpm gen:live` writes the bundle; `pnpm lint` fails a stale one. Each transition carries `meta.motion` or `meta.instant`; the page fills the machine's named actions with its DOM work; `<html data-session data-access data-needs data-signin data-overlay>` shows each region's state. Tests come from the machine (test/viewer-machine.test.ts): every shortest path, played on spies.

## When to switch

A page that needs more than a few KB of shared code beyond XState: move the pages to a real build (D). XState 6 or a smaller runtime (a hand-written interpreter for the same config): rebuild the bundle, the machines stay.
