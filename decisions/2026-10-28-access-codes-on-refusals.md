---
title: A refused read carries a code that says what the caller does next
status: current
date: 2026-10-28
area: Run and change
replaces: []
replaced_by: []
covers: [src/errors.ts]
verified: b16131a
sources: [designs/2026-10-28-signed-in-reads.md, WA-958]
---
## Problem

A login wall or a captcha on a read was not terminal: the runtime retried it for hours and the caller gave up with "the worker did not answer".

## Options

For carrying the code over the durable hop: the HTTP status alone (403 already means a spend refusal), a tagged message head (parsed from prose), error metadata (typed, kept in the journal; picked).

## Choice

autobrowse detects, so it owns the list: `need_login`, `platform_blocked`, `rate_limited`, `upstream_broken`, taken from Agent-Reach's fixed codes. The wall's kind is kept on `NeedsHuman`, and on a GET the facade turns it into a coded, terminal error. The caller decides: weaver retries signed in on `need_login` or `platform_blocked`, never on `rate_limited`, which would move the volume onto the account.

## When to switch

Not recorded.
