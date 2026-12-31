---
title: "Session snapshots: sealed, versioned Playwright storageState in S3"
status: current
date: 2026-11-25
area: Trust
replaces: []
replaced_by: []
covers: [src/authbridge/snapshot.ts, src/authbridge/bridge.ts]
verified: 259e14c7
sources: [designs/2026-11-25-authbridge.md, WA-1440]
---
## Problem

A profile's sign-in lived only in its folder on this Mac: no backup, no other machine could use it.

## Options

Where:
- A. In autobrowse, extract later: picked.
- B. Own package now: splits sign-in context.
- C. credvault: charter excludes browsers; a cookie jar isn't a credential.
- D. Hosted contexts: paid, not self-hosted.

Capture:
- 1. Folder copy: Mac only, GBs.
- 2. storageState: portable, KBs.
- 3. Both: picked.

## Choice

A + 3 (owner, 11-25). After a signed-in run, storageState is encrypted at rest and versioned in S3 ([storage-state snapshots](../how-it-works/storage-state-snapshots.md)); restore moves the existing folder aside as the local copy. Single writer: only the profile's holder may save, so sign-in never forks; a signed-out state never becomes newest unless forced. Imports from autobrowse only the session-cookie table and one page probe, so it can leave as a package.

## When to switch

A second consumer: extract to its own package.
