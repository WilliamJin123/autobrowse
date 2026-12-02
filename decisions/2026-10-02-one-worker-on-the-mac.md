---
title: One worker, the desk, on the operator's Mac
status: current
date: 2026-10-02
area: Runtime and jobs
replaces: [2026-09-19-worker-on-aws-box]
replaced_by: []
covers: [src/app/desk.ts, deploy/desk/install.sh]
verified: b16131a
sources: [deploy/README.md, designs/2026-09-29-realistic-browser.md, designs/2026-09-29-reddit-desk.md]
---
## Problem

The box cost money every month, and its datacenter IP and software WebGL were flagged by X, LinkedIn and Cloudflare. The Mac's Google Chrome showed no tells.

## Options

From 09-29: a static ISP proxy (monthly spend), a cloud GPU (about $400 a month, rejected), a small always-on machine at home (residential IP, real GPU). Not recorded on 10-02 beyond cost.

## Choice

The box was retired; its data was archived to the shots bucket. The desk worker runs under launchd on the Mac with its home IP and Chrome profiles. Calls wait while the Mac sleeps, so a sleeping Mac stops all work until it wakes.

## When to switch

A second machine or many owners: the local runner card names the move to a shared Postgres runtime on a server.
