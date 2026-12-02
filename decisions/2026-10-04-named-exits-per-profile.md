---
title: Each browser profile leaves through a named exit
status: current
date: 2026-10-04
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/egress.ts]
verified: b16131a
sources: [designs/2026-10-04-egress.md]
---
## Problem

Google caps searches and LinkedIn blocks by IP. The home IP must stay clean, and datacenter IPs are blocked at once.

## Options

Datacenter IPs (blocked at once). Residential proxies ($1.5-8/GB: $1-8 per 1k Google searches). A 4G modem (about $30-60/mo flat, a new IP on demand). A static ISP IP (about $3-5/mo, one stable IP per signed-in account). Priorities (owner, 10-04): in house, cheapest, grows as we scale.

## Choice

A seam that takes any mix. Each site or profile maps to a named exit; anything unlisted goes out on the machine's own line. An exit may rotate through a "change IP" URL. On Google's block page, a rotating exit gets a new IP before the captcha solver runs. A rotating exit never serves a signed-in site: startup refuses that config. Exits belong to the operator, and every owner's browsers use them.

## When to switch

A 4G exit pays past about 1k searches a day or $50 a month of metered spend. HTTP calls through an exit wait until a caller needs one.
