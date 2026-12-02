---
title: Each site's sign-in is its own code or a form spec
status: replaced
date: 2026-10-05
area: Workflows
replaces: []
replaced_by: [2026-11-26-sign-ins-as-branching-walks]
covers: []
verified: b16131a
sources: [designs/2026-09-27-screens.md, designs/2026-10-05-flow-fallback-audit.md, designs/2026-11-26-branching-sign-ins.md]
---
## Problem

Every site signs in differently, and sign-in pages branch more than any other page.

## Options

Not recorded.

## Choice

A site's sign-in was TypeScript per site (Google, Microsoft and Cloudflare as code walks), or a `formLogin` or `oauthLogin` spec.

## When to switch

Replaced 11-26: hand-written sign-ins could not be healed as data, and a screen that types a secret had no second check.
