---
title: "Single worker on the operator's Mac, residential IP"
status: current
date: 2026-10-02
area: Runtime and jobs
replaces: [2026-09-19-worker-on-aws-box]
replaced_by: []
covers: [src/app/worker.ts]
verified: 259e14c7
sources: [deploy/README.md, designs/2026-09-29-realistic-browser.md, designs/2026-09-29-reddit-desk.md]
---
## Problem

The AWS box cost money monthly, and X, LinkedIn and Cloudflare flagged its datacenter IP and software WebGL. The Mac's Chrome showed no tells.

## Options

- Static ISP proxy: monthly spend.
- Cloud GPU: ~$400/mo, rejected.
- Small always-on machine at home: residential IP, real GPU.

Not recorded on 10-02 beyond cost.

## Choice

The box is retired, its data archived to the shots bucket. The worker runs on the Mac ([under durable's host](2026-12-21-worker-under-durables-host.md)) with the home IP and Chrome profiles. Calls queue while the Mac sleeps; sleep stops all work. Since 12-21 its runs live in durable's Postgres on this Mac ([runs on durable's door](2026-12-21-runs-on-durable-door.md)).

## When to switch

A second machine or many owners: its worker points at the same database (see the door card).
