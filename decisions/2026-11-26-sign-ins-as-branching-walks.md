---
title: "Sign-ins as typed branching walk data; heal adds a branch"
status: current
date: 2026-11-26
area: Workflows
replaces: [2026-10-05-sign-in-code-per-site]
replaced_by: []
extends: [2026-09-30-walks-are-data]
covers: [src/walks/login.ts, src/walks/login-heal.ts, src/walks/logins/index.ts]
verified: 259e14c7
sources: [designs/2026-11-26-branching-sign-ins.md]
---
## Problem

Sign-ins were code per site or a form spec. A new screen meant a code change, and the walker could type a secret on an unmatched page.

## Options

Five options on one runtime (`walk()`) and one hook (`SiteLogin` under `loginProvider`). A, built walk plus shared screens and ops: picked (owner). C follows as its own task.

## Choice

Each built-in sign-in is a typed data file in `src/walks/logins/`, schema-checked on load; decision logic (Google's second step, Microsoft push) lives in named kit ops. Built-ins load first; mods and owner logins can't replace them. Heal starts from the failure page and adds a branch. Holds by case on a short ladder; rejected password is strict.

## When to switch

Not recorded.
