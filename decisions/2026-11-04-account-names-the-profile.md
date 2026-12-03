---
title: "plan.account selects the profile; agent sessions never auto sign in"
status: current
date: 2026-11-04
area: Browser
replaces: []
replaced_by: []
covers: [src/workflows/compiled-deps.ts]
verified: b16131a
sources: [designs/2026-11-04-provider-logins.md, WA-1036]
---
## Problem

A provider wall on another product (Google on YouTube) found no sign-in, because the runner signed in as the session's site. The fix then signed in to the first account found, possibly the wrong one.

## Options

- A: `plan.account` names the profile; an agent never signs in by itself; one mapper on every run path (picked).
- B: sign in as the session's site: the original, which missed a Google wall on YouTube.
- C: sign in to the first account found: no wall, but possibly the wrong account.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

An agent's `open` never signs in; a wall returns the login name and eligible accounts, and the agent picks. Every workflow takes `plan.account`; one mapper, `runnerForAccount`, resolves it to the account's profile on every run path. No fallback from a bare name to the owner's main account. One Chrome profile per account. Desk legs and the headless agent still sign in at a wall, since the input names the account.

## When to switch

Not recorded.
