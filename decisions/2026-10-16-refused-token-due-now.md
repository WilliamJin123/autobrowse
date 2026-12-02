---
title: A token a platform refused is due for renewal at once
status: current
date: 2026-10-16
area: Run and change
replaces: []
replaced_by: []
covers: [src/sites/refused.ts]
verified: b16131a
sources: [designs/2026-10-16-refused-tokens.md, WA-976]
---
## Problem

A revoked token kept failing calls until its lapse date came round, because renewal went by date alone.

## Options

A queue in the facade was rejected: the send must be journaled to be durable. Restate state was rejected for a file: the CLI and the worker on one Mac read the same rows, and `site status` works with the runtime down. 10-29: treating every Meta 190 as a refusal was rejected; the probe decides.

## Choice

A refused token (revoked, `invalid_grant`, a 401 on the who-am-I probe) is kept by name in a JSON file on the desk and is due at once. Renew runs its setup again, one try a day; after two failed days one notice says what a person must do. One row is one incident; names, sites, dates and the site's words only, never a value.

## When to switch

Not recorded.
