---
title: "Multi-engine via Playwright with a per-family capability table"
status: current
date: 2026-11-26
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/engines.ts]
verified: 259e14c7
sources: [designs/2026-11-26-browser-engines.md, WA-1450]
---
## Problem

Every session was Google Chrome. Owner asked for Edge, Brave, Opera GX, Firefox, WebKit, iPhone Safari (11-25).

## Options

- A. Playwright engines + capability table: picked.
- B. WebDriver BiDi to stock Firefox: second API, every flow ported.
- C. WebdriverIO/Appium for real Safari: second API, no request interception.
- D. Hosted browser clouds: paid, not self-hosted.

## Choice

`BROWSER_ENGINE` picks one; `--engine` per session. Profile folder per engine (Chromium shares Chrome's). A guard that can't work on an engine refuses the session (the nav fence instead falls back to routes unless `FENCE_HOPS=block`); the session logs what its family lacks. Cost: Playwright's Firefox/WebKit builds are distinguishable from stock. On Mac, `chrome` runs Chrome for Testing (11-27).

## When to switch

Real Safari / iOS Simulator (C): open decision for the owner.
