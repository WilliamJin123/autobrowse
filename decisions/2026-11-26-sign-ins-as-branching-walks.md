---
title: Every sign-in is a branching walk; heal adds a branch
status: current
date: 2026-11-26
area: Workflows
replaces: [2026-10-05-sign-in-code-per-site]
replaced_by: []
covers: [src/walks/login.ts, src/walks/login-heal.ts, src/walks/logins/index.ts]
verified: b16131a
sources: [designs/2026-11-26-branching-sign-ins.md]
---
## Problem

Sign-ins were code per site or a form spec. A new screen meant a code change, and the walker could type a secret on a page no screen matched.

## Options

Five options, all on one runtime (`walk()`) and one hook (a `SiteLogin` under `loginProvider`). A, a sign-in is a built walk and the kit is shared screens and ops, was picked (owner: "sure we cand o A"). C follows as its own task.

## Choice

A. Each built-in sign-in is a typed data file in `src/walks/logins/`, checked by the walk schema on load; decision code (Google's second step, Microsoft's push) lives in kit ops the file names. Built-in walks load first, so no mod or owner login replaces one. Heal works from the failure page and adds a branch. Holds go by case on a short ladder; a rejected password is strict.

## When to switch

Not recorded.
