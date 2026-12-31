---
title: "Rate limits per account and bucket; limits.json overrides code defaults"
status: current
date: 2026-10-29
area: Trust
replaces: []
replaced_by: []
covers: [src/sites/caps.ts, src/sites/limits.ts]
verified: 259e14c7
sources: [designs/2026-10-29-cap-tries.md, designs/2026-11-11-cap-sources.md]
---
## Problem

Sites restrict accounts that act or read too much per day. Refused acts also spend the site's patience, and one account's reads must never spend another's quota.

## Options

- 10-29: per bucket with a buffer: picked.
- 11-11: per-source caps (A): picked. Site-wide raise (B): rejected; it reopens accounts the code shuts.

## Choice

Atomic: a call takes all its buckets or none ([rate-limit buckets](../how-it-works/rate-limit-buckets.md)). Over cap is shed with a retry-after (seconds until reset), never queued. Two counters per bucket: uses under the cap, and tries (every call that reached the site) with a buffer of 0.25 for acts and 0.5 for reads. An act counts on the site's own confirmation, not the click. `limits.json` overrides per site, account and bucket, hot-reloaded.

## When to switch

Warm-up caps by account age (WA-1148): designed, deferred until shaped from real per-site behavior.
