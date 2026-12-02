---
title: "Single encrypted document store, per-kind access gate"
status: current
date: 2026-10-20
area: Trust
replaces: []
replaced_by: []
covers: [src/files/store.ts]
verified: b16131a
sources: [designs/2026-10-20-files.md, designs/2026-10-12-papers.md]
---
## Problem

ID papers had a sealed, gated store; other form documents (transcript, resume) had none, though they are personal data too.

## Options

- Papers plus a second docs store: rejected; two ciphers, indexes, backups and upload paths.
- Old `papers` CLI and refs removed, not kept (break compat).

## Choice

One store, encrypted on this Mac under the wallet's Keychain key, backed up to a bucket only the owner's AWS user can access. The gate is per kind, so ID papers stay as strict. Text is extracted once at add time; agents never get the bytes. Uploads stream from memory, never a temp file (Chrome reads file paths lazily).

## When to switch

Not recorded.
