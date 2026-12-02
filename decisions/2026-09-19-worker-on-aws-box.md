---
title: The worker runs on an AWS box, the desk on the Mac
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

Sites must be reached from a machine that is always on, and some sites only accept the operator's home IP and Chrome profiles.

## Options

Not recorded.

## Choice

The `sites` worker ran in a container on an AWS box (ECR image, `/data` volume, CI deploy). A second worker, the desk, ran on the Mac for sites that need the home IP and real Chrome (Reddit from 09-29).

## When to switch

Not recorded. Replaced 10-02 to cut cost; the box's datacenter IP was also flagged on sight by X, LinkedIn and Cloudflare (09-29).
