---
title: "Revoked token: immediate refresh, tracked in a file outside the runtime"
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

A revoked token kept failing calls until its expiry date, because renewal was date-based only.

## Options

- Queue in the facade: rejected; the send must be journaled to be durable.
- Restate state: rejected for a file; CLI and worker on one Mac read the same rows, and `site status` works with the runtime down.
- 10-29, every Meta error 190 as a revocation: rejected; the probe decides.

## Choice

A refused token (revoked, `invalid_grant`, 401 on the who-am-I probe) is recorded by name in a JSON file on the desk and is due at once. Renewal reruns setup, one try a day; after two failed days, one notice says what a person must do. One row per incident; names, sites, dates and the site's message only, never a value.

## When to switch

Not recorded.
