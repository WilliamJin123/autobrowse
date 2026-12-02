---
title: Caps are per account and bucket, with an operator file over code defaults
status: current
date: 2026-10-29
area: Trust
replaces: []
replaced_by: []
covers: [src/sites/caps.ts, src/sites/limits.ts]
verified: b16131a
sources: [designs/2026-10-29-cap-tries.md, designs/2026-11-11-cap-sources.md]
---
## Problem

Sites restrict an account that acts or reads too much in a day. A refused act also spends the site's patience, and one account's reads must never spend another's.

## Options

10-29: per bucket with a buffer (picked). 11-11: per-source caps (A, picked); a site-wide raise (B) was rejected: it would reopen accounts the code shuts.

## Choice

Each call takes all its buckets or none; over a cap it is refused with the seconds until the day turns, never queued. Two counts per bucket: uses stay under the cap, and tries (failed or refused calls) get a buffer of 0.25 for acts and 0.5 for reads. An act's proof is the site's own answer, not the button. `limits.json` beside the ledger overrides the code per site, account and bucket, and is read again on change.

## When to switch

Warm-up caps by account age (WA-1148) were designed and deferred: the owner wants them formed from how people behave per site.
