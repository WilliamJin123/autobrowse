---
title: API keys are credentials in the vault; env is a projection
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

Vendor API keys lived in env files, apart from the credentials. Two sources drift, and a key value turned up in a local env file read.

## Options

A new key store was rejected: the audit chain, SSM sync, owner isolation and the Accounts page exist for credentials already. A login with optional fields was rejected: `username` is read in many places.

## Choice

A key is a credential of its own schema in the vault, one row per key. The env names are a projection the vault rewrites on every key write; the projection is also the offline fallback. When a caller names an account, there is no fallback to the operator's key: that would leak billing and data. Rotation keeps the address. A value comes from the clipboard, stdin or a hidden prompt, never an argument, and is never printed.

## When to switch

Not recorded.
