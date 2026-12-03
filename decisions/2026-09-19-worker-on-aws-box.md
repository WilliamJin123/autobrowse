---
title: "Split deploy: sites worker on AWS, desk worker on the Mac"
status: replaced
date: 2026-09-19
area: Runtime and jobs
replaces: []
replaced_by: [2026-10-02-one-worker-on-the-mac]
covers: []
verified: b16131a
sources: [designs/2026-09-19-deploy.md, designs/2026-09-29-reddit-desk.md, designs/2026-09-29-realistic-browser.md, deploy/README.md]
---
## Problem

Sites need an always-on host; some accept only the home IP and real Chrome profiles.

## Options

- A: split deploy: the `sites` worker in a container on AWS, the desk worker on the Mac (picked): always on, with the home IP only where a site needs it.
- B: everything on the Mac: one host and the home IP everywhere, but nothing runs while it sleeps (where it went on 11-16).
- C: everything on AWS with a residential proxy: always on, but proxies cost per GB and some sites still want a real Chrome profile.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

The `sites` worker ran in a container on AWS (ECR image, `/data` volume, CI deploy). The desk worker ran on the Mac for sites that need the home IP and real Chrome (Reddit from 09-29).

## When to switch

Not recorded. Replaced 10-02: cost, and X, LinkedIn and Cloudflare flagged the datacenter IP on sight (09-29).
