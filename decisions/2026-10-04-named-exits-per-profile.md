---
title: "Egress routing: named proxy exit per profile, home line by default"
status: current
date: 2026-10-04
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/egress.ts]
verified: 259e14c7
sources: [designs/2026-10-04-egress.md]
---
## Problem

Google caps searches and LinkedIn blocks by IP. The home IP must stay clean; datacenter IPs are blocked at once.

## Options

- Datacenter IPs: blocked at once.
- Residential proxies: $1.5-8/GB ($1-8 per 1k Google searches).
- 4G modem: ~$30-60/mo flat, new IP on demand.
- Static ISP IP: ~$3-5/mo, one stable IP per signed-in account.

Priorities (owner, 10-04): in house, cheapest, scales.

## Choice

A pluggable egress seam. Each site or profile maps to a named exit; anything unlisted uses the machine's own line, unless [escalation](2026-12-20-escalate-blocked-sites.md) moves a blocked site. Rotating exits change IP via a "change IP" URL; on Google's block page they rotate before the captcha solver runs. A rotating exit never serves a signed-in site (rejected at startup). Exits are operator-level, shared by all owners.

## When to switch

A 4G exit pays off past ~1k searches/day or $50/mo of metered spend. HTTP calls through an exit wait for a caller that needs one.
