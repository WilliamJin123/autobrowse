---
title: "Continuous deploy by a 1-min launchd poll of HEAD"
status: replaced
date: 2026-10-03
area: Runtime and jobs
replaces: []
replaced_by: [2026-12-21-worker-under-durables-host]
covers: []
verified: f1b9bd42
sources: [designs/2026-10-03-desk-deploy.md]
---
## Problem

The worker runs from the shared checkout that sessions commit to. Commits must reach prod unattended; half-made edits must never ship.

## Options

- launchd poll every minute: picked; one `git rev-parse`.
- post-commit hook: fires on every commit, mid-rebase too, and misses `git pull`.

## Choice

HEAD of the checkout is the release; no `git pull` (it would move files under other sessions). Uncommitted changes under `src/` block the deploy, since the worker loads from disk. A non-booting commit is reported once; rollback is the next commit. Runs on plain node, which holds Full Disk Access for `~/Documents`.

## When to switch

Not recorded. A server deploy would replace it.
