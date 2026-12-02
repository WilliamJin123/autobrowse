---
title: A "Continue with" sign-in goes through one provider registry, never per-site code
status: current
date: 2026-09-20
area: Workflows
replaces: []
replaced_by: []
covers: [src/auth/providers.ts]
verified: b16131a
sources: [designs/2026-09-20-oauth-sign-in.md]
---
## Problem

Many sites sign in through a provider's button ("Continue with Google"). Each one was ad hoc: a per-site `oauthLogin` for two sites, and API consent by hand.

## Options

Not recorded.

## Choice

A provider is one entry in `src/auth/providers.ts`: how its button reads on any site, where its pages live, and its sign-in. A credential that says `via <provider>` makes any site sign in through it, with no per-site code. "Signed in" means the page is no longer a wall. API consent is not in the registry: it stays a hand-written flow per provider in `src/browser/flows/`.

## When to switch

Not recorded.
