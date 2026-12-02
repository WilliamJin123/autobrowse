---
title: Captchas are solved by a model that sees, beside the hands
status: current
date: 2026-09-25
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/captcha/index.ts]
verified: b16131a
sources: [designs/2026-09-25-captcha.md, designs/2026-11-05-captcha-panel.md, designs/2026-10-28-signed-in-reads.md, WA-1095]
---
## Problem

Sign-ups and reads stop on reCAPTCHA, hCaptcha, Turnstile and picture puzzles. The owner allowed the agent to solve them, pictures included (09-25).

## Options

11-05: a panel of models from different makers that vote. Built, left off: on 100 grids it scored worse than Sonnet alone. Crops were dropped: they hurt the strongest model.

## Choice

`src/browser/captcha` imports only Playwright's types and the hands. Any model that sees is the eyes. The picture is the captcha box alone, cut in memory, never written to disk. Without eyes only the checkbox is solved; the rest goes to a person. A throw returns unsolved with the reason and never crashes the flow. The renderer's read path uses the same solver after its wait (10-28).

## When to switch

Turn the panel on when a second model scores near the lead.
