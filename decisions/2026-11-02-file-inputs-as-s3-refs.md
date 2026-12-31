---
title: "Typed workflow inputs (zod); files as content-addressed S3 refs"
status: current
date: 2026-11-02
area: Workflows
replaces: []
replaced_by: []
covers: [src/owner.ts, src/workflows/image.ts]
verified: 259e14c7
sources: [designs/2026-11-02-typed-inputs-files-undo.md]
---
## Problem

Inputs were untyped strings, and a file input was a local path: dead on a server and for other users.

## Options

- A: S3 object ref, hash in the key: picked.
- B: id in the sealed file store: one Mac's, sealed by its Keychain.
- C: presigned URL from wren: a retry after expiry fails.
- D: local path: dev only.

## Choice

Inputs use zod types inferred from the recording. A file is a content-addressed string ref to `inputs/owners/<owner>/<hash>.<ext>` (`inputs/` for the default owner), read at use with the owner's credentials, cached by hash per owner. The hash in the key verifies the bytes. The cache, not the journal, holds the local path (a journaled path is wrong on another host). Undo cleans only private leftovers; public objects are never deleted.

## When to switch

Not recorded.
