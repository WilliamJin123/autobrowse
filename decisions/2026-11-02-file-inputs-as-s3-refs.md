---
title: Workflow inputs are typed from the recording; a file is an S3 ref
status: current
date: 2026-11-02
area: Workflows
replaces: []
replaced_by: []
covers: [src/owner.ts, src/workflows/image.ts]
verified: b16131a
sources: [designs/2026-11-02-typed-inputs-files-undo.md]
---
## Problem

A workflow's inputs were untyped strings, and a file input was a path on this Mac: dead on a server and for other users.

## Options

File inputs: A, an S3 object ref with the hash in its key (picked); B, an id in the sealed files store (one Mac's, sealed by its Keychain); C, a presigned URL from wren (a retry after expiry fails); D, a local path (kept for local dev only).

## Choice

Input fields take zod's own types, read from the recording. A file input is a string ref to `inputs/owners/<owner>/<hash>.<ext>`, presigned at use and cached by hash per owner (owner: "as long as it scales to multi user and … on a server"). The hash in the key proves the bytes. The cache, not the journal, holds the local path, since a journaled path is wrong on another host. Undo steps clean only private leftovers; a public object is never deleted.

## When to switch

Not recorded.
