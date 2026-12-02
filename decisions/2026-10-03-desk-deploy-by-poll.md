---
title: The desk deploys by a one-minute launchd poll of HEAD
status: current
date: 2026-10-03
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [deploy/desk/update.mjs]
verified: b16131a
sources: [designs/2026-10-03-desk-deploy.md]
---
## Problem

The worker runs from the shared checkout where sessions commit. A commit must reach prod without a person, and a half-made edit must never ship.

## Options

- A launchd poll every minute (picked): costs one `git rev-parse`.
- A post-commit hook: fires on every commit, mid-rebase ones too, and misses `git pull`.

## Choice

The poll. HEAD of this checkout is the release; there is no `git pull`, which could move files under other sessions. An uncommitted change under `src/` holds the deploy, because the worker loads files from disk. A commit that does not boot is reported once; the next commit is the fix. The script runs on plain node, which holds the Full Disk Access `~/Documents` needs.

## When to switch

Not recorded. A server deploy would replace it.
