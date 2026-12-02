---
title: The run's account picks the profile; an agent's open never signs in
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

A page on a provider's product (a Google wall on YouTube) found no sign-in, because the runner signed in as the session's site. Then the fix signed in to the first account it found, which can be the wrong one.

## Options

The 10-29 rule, "a login URL signs in", was reversed for agent sessions (owner, 11-04: expose the sign-in and the accounts, do not auto sign in).

## Choice

An agent's explore `open` never signs in. A wall answers with the login's name and the accounts that could sign in; the agent picks. Every workflow takes `plan.account`. One mapper, `runnerForAccount`, turns it into that account's profile on every run path. A site with no login reaches a provider's account only through a label; a bare name never falls back to the owner's main account. One Chrome profile per account stays the rule. Desk legs and the headless agent still sign in at a wall, because the run's input names the account.

## When to switch

Not recorded.
