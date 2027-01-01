---
title: "Cold-email tools removed: sending domains and inbox setup live in git history"
status: current
date: 2026-12-31
area: Workflows
replaces: []
replaced_by: []
covers: [src/engine/service-names.ts, src/app/services-browser.ts]
verified: 5e9627723
sources: [session logs (no run in 45 days), job database (no run since 2026-11-09)]
---
## Problem

The tools that bought sending domains and set up cold-email inboxes (`domain`, `redirect`, `domains`, `workspace`, `warmup`) were made for Wren, which closed on 2026-12-20. Nobody ran them in 45 days; the job database has no run since 2026-11-09. A public package kept shipping them, with their clients, keys and AWS dependencies.

## Options

- A. Keep them: every change to the engine, settings and map still has to carry them.
- B. Move them to a mod or a second package: work and upkeep for a tool with no user.
- C. Delete them end to end; git keeps the code (picked).

## Choice

C. Gone: the five commands, their eight workflows, their API clients, the Google admin DKIM and logo flows, the free-account list, and the `domainWorkflow` export. Kept: what other features use (`bootstrap` and the Cloudflare token check, sign-in walks and site rows, mail reading, `google photo`). The `purchase` and `password` guards stay in the engine, tested on a test-only workflow (`test/order-demo.ts`).

## When to switch

Someone sends cold email again: take the code from the commit before this card.
