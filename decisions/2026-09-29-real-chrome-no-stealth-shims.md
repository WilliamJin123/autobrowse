---
title: "Real Google Chrome via Patchright; no stealth patches"
status: current
date: 2026-09-29
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/fingerprint.ts, src/browser/session.ts]
verified: 259e14c7
sources: [designs/2026-09-29-realistic-browser.md, designs/2026-09-22-browser-identity-and-frames.md]
---
## Problem

X, LinkedIn and Cloudflare fingerprint the machine. Bundled headless Chromium exposed software WebGL, no plugins and a headless UA.

## Options

- Stealth plugins or init-script shims: rejected; each patched property is itself a tell.
- Spoofed OS user agent: rejected; contradicts fonts, client hints and WebGL.
- Real Chrome reporting its true fingerprint: picked. `autobrowse fingerprint` measures the tells.

## Choice

Google Chrome (on a Mac, Chrome for Testing by default) via Patchright (fixes the `Runtime.enable` CDP leak). UA and client hints are read from this host's Chrome, never templated, but Chrome for Testing gets the "Google Chrome" brand added. Headed is otherwise untouched; headless is rewritten to match headed ("HeadlessChrome" to "Chrome"). No `navigator` shims outside the opt-in `proctored` explore preset.

## When to switch

The IP is the largest remaining signal: a flagged IP needs an egress exit, not browser changes.
