---
title: Real Chrome tells the truth about its machine; no stealth shims
status: current
date: 2026-09-29
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/fingerprint.ts, src/browser/session.ts]
verified: b16131a
sources: [designs/2026-09-29-realistic-browser.md, designs/2026-09-22-browser-identity-and-frames.md]
---
## Problem

X, LinkedIn and Cloudflare check what the browser says about the machine. Bundled headless Chromium showed software WebGL, no plugins and a headless user agent.

## Options

- Stealth plugins or init-script shims: rejected; each patched property is a tell of its own.
- Fake another OS's user agent: rejected; it breaks against fonts, client hints and WebGL.
- Real Google Chrome, read for what it says (picked).

`autobrowse fingerprint` measures the tells first.

## Choice

Google Chrome, driven through Patchright (it removes the `Runtime.enable` leak). The user agent and client hints are read off this host's own Chrome, never written per platform. Headed Chrome is left alone; headless Chrome is made to say what headed says, with "HeadlessChrome" changed to "Chrome". No property shims on `navigator`.

## When to switch

The IP is the biggest signal left: a site that flags this IP needs an exit (a proxy or another machine), not a browser change.
