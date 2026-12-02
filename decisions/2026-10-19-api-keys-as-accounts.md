---
title: "API keys as vault credentials; env vars are a generated projection"
status: current
date: 2026-10-19
area: Trust
replaces: []
replaced_by: []
covers: [src/app/cli-keys.ts]
verified: b16131a
sources: [designs/2026-10-19-api-keys-as-accounts.md]
---
## Problem

Vendor API keys lived in env files, apart from credentials. Two sources drift, and a key value surfaced in a local env read.

## Options

- New key store: rejected; audit chain, SSM sync, owner isolation and the Accounts page already exist for credentials.
- Login with optional fields: rejected; `username` is read in many places.

## Choice

Each key is a credential with its own schema, one row per key. Env vars are a projection rewritten on every key write, and the offline fallback. When a caller names an account, there is no fallback to the operator's key (it would leak billing and data). Rotation keeps the address. Values come from clipboard, stdin or a hidden prompt, never argv, and are never printed.

## When to switch

Not recorded.
