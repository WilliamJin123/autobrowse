---
title: "Typed terminal error codes on refused reads"
status: current
date: 2026-10-28
area: Run and change
replaces: []
replaced_by: []
covers: [src/errors.ts]
verified: 259e14c7
sources: [designs/2026-10-28-signed-in-reads.md, WA-958]
---
## Problem

A login wall or captcha on a read wasn't terminal: the runtime retried for hours and the caller gave up with "the worker did not answer".

## Options

How to carry the code across the durable hop:
- HTTP status alone: 403 already means a spend refusal.
- Tagged message prefix: parsed from prose.
- Error metadata: typed, journaled; picked.

## Choice

autobrowse detects, so it owns the code list: `need_login`, `platform_blocked`, `rate_limited`, `upstream_broken` (from Agent-Reach's fixed codes). The wall's kind rides on `NeedsHuman`; on a GET the facade converts it to a coded terminal error. The caller decides: weaver retries signed in on `need_login` or `platform_blocked`, never on `rate_limited` (that would shift volume onto the account).

## When to switch

Not recorded.
