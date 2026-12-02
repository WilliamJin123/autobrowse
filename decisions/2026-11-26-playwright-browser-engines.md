---
title: Other browser engines through Playwright, with a capability table
status: current
date: 2026-11-26
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/engines.ts]
verified: b16131a
sources: [designs/2026-11-26-browser-engines.md, WA-1450]
---
## Problem

Every local session was Google Chrome. The owner asked for Edge, Brave, Opera GX, Firefox, WebKit and iPhone Safari (11-25).

## Options

Priorities: one driver API for every flow; no engine runs without a guard the session needs; free and self-hosted; how real the engine looks.

- A. Playwright's engines plus a table of what each family can do (picked).
- B. WebDriver BiDi to stock Firefox: a second API; every flow needs a port.
- C. WebdriverIO or Appium for real Safari: a second API with no request interception.
- D. Hosted browser clouds: paid, not self-hosted.

## Choice

A. `BROWSER_ENGINE` picks one engine; `--engine` sets it for one session. Each engine has its own profile folder. A guard that cannot work on an engine refuses the session, and the session logs what its family lacks. Playwright's Firefox and WebKit builds can be told apart from the ones a person installs: that is the cost of A. On a Mac, `chrome` runs Chrome for Testing (11-27).

## When to switch

Real Safari or iOS Safari on the Simulator (option C) is an open decision for the owner.
