---
title: "Multi-tenancy: one process per tenant, namespaced resources"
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

Several businesses share one autobrowse with isolated data, but every account, profile, ledger and SSM path assumed one owner.

## Options

Not recorded.

## Choice

Owner = tenant; one process serves one owner (`AUTOBROWSE_OWNER` or `--owner`). Per owner: files dir, env, SSM path, Keychain item, AWS session tag, service names (`_<owner>` suffix). The default owner keeps the pre-tenancy names, so no migration. Owner ids are wren client ids.

## When to switch

Not recorded.
