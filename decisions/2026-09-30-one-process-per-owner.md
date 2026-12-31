---
title: "Multi-tenancy: one process per tenant, namespaced resources"
status: current
date: 2026-09-30
area: Runtime and jobs
replaces: []
replaced_by: []
covers: [src/owner.ts, src/app/owner.ts]
verified: 259e14c7
sources: [designs/2026-09-30-owner-keys.md]
---
## Problem

Several businesses share one autobrowse with isolated data, but every account, profile, ledger and SSM path assumed one owner.

## Options

- A: one process per tenant with namespaced resources (picked): isolation by process; the default owner keeps the old names, so no migration.
- B: one process, a tenant id on every call and row: fewer processes, but one missed scope leaks across tenants.
- C: a container or VM per tenant: the strongest wall, but heavy for a Mac and its Chrome profiles.

Backfilled 12-03 from the card's own constraints; the design docs kept no comparison.

## Choice

Owner = tenant; one process serves one owner (`AUTOBROWSE_OWNER` or `--owner`). Per owner: files dir, env, SSM path, Keychain item, AWS session tag, service names (`_<owner>` suffix). The default owner keeps the pre-tenancy names, so no migration. Owner ids are wren client ids.

## When to switch

Not recorded.
