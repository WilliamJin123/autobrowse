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

Not recorded. The 10-29 rule "a login URL signs in" was reversed for agent sessions (owner, 11-04: expose the sign-in and accounts, don't auto sign in).

## Choice

An agent's `open` never signs in; a wall returns the login name and eligible accounts, and the agent picks. Every workflow takes `plan.account`; one mapper, `runnerForAccount`, resolves it to the account's profile on every run path. No fallback from a bare name to the owner's main account. One Chrome profile per account. Desk legs and the headless agent still sign in at a wall, since the input names the account.

## When to switch

Not recorded.
