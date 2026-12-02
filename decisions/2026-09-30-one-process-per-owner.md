---
title: One process serves one owner, with its own names everywhere
status: current
date: 2026-09-30
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/owner.ts, src/app/owner.ts]
verified: b16131a
sources: [designs/2026-09-30-owner-keys.md]
---
## Problem

Several businesses must use one autobrowse with their data apart. Every account, profile, ledger and SSM path assumed one owner.

## Options

Not recorded.

## Choice

An owner is a tenant, and one process serves one owner (`AUTOBROWSE_OWNER` or `--owner`). Each owner has its own files folder, env, SSM path, Keychain item, AWS role session tag and service names (suffix `_<owner>`). The default owner keeps every name from before owners existed, so nothing stored moved. Owner names follow wren client ids.

## When to switch

Not recorded.
