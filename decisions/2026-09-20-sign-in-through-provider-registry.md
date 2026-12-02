---
title: "Provider registry: one OAuth \"Continue with X\" sign-in for every site"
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

Sites sign in through a provider button ("Continue with Google"). Each was ad hoc: a per-site `oauthLogin` for two sites, API consent by hand.

## Options

Not recorded.

## Choice

A provider is one entry in `src/auth/providers.ts`: its button matcher, its origins, its sign-in. A credential marked `via <provider>` routes any site through it, with no per-site code. Success means the page is no longer an auth wall. API consent stays out: one hand-written flow per provider in `src/browser/flows/`.

## When to switch

Not recorded.
