---
title: One sealed store for every file a form takes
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

ID papers had a sealed store with a gate. Other documents a form takes (a transcript, a resume) had none, and they are personal data too.

## Options

Papers plus a second docs store was rejected: two ciphers, indexes, backups and upload paths. Old `papers` CLI and refs were removed, not kept (break compat).

## Choice

One store, sealed on this Mac under the wallet's Keychain key, backed up to a bucket only the owner's AWS user may touch. The gate is per kind, so ID papers stay as strict as before. Text is read once at add time, so an agent never gets the bytes. An upload is from memory, never a temp file: Chrome reads a file path lazily.

## When to switch

Not recorded.
