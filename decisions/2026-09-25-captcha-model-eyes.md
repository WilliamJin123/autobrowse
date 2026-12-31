---
title: "Captcha solving by a vision model, through the input facade"
status: current
date: 2026-09-25
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/captcha/index.ts]
verified: 259e14c7
sources: [designs/2026-09-25-captcha.md, designs/2026-11-05-captcha-panel.md, designs/2026-10-28-signed-in-reads.md, WA-1095]
---
## Problem

Sign-ups and reads stop on reCAPTCHA, hCaptcha, Turnstile and image puzzles. The owner allowed solving them (09-25).

## Options

- Multi-vendor model ensemble that votes (11-05): built, off; scored below Sonnet alone on 100 grids. Crops hurt the strongest model; dropped.
- Single vision model: picked.

## Choice

`src/browser/captcha` depends only on Playwright types, `Hands`, the page world and the screenshot gate; any vision model plugs in. Input is the captcha box cropped in memory, never on disk. With no vision model, only the checkbox, press-and-hold and DataDome's slider are solved; the rest goes to a human. Errors return unsolved with a reason, never a crash. The renderer's read path reuses the solver (10-28).

## When to switch

Turn the ensemble on when a second model scores near the leader.
