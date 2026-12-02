---
title: A profile's sign-in is saved as a sealed, versioned snapshot
status: current
date: 2026-11-25
area: Trust
replaces: []
replaced_by: []
covers: [src/authbridge/snapshot.ts, src/authbridge/bridge.ts]
verified: b16131a
sources: [designs/2026-11-25-authbridge.md, WA-1440]
---
## Problem

A profile's sign-in lived only in its folder on this Mac. A broken or signed-out profile had no copy, and no other machine could use it.

## Options

Where: A, inside autobrowse, split out later (picked); B, its own package now (cuts the sign-in context in half); C, in credvault (its charter is no browser, and a cookie jar is not a credential); D, hosted contexts (paid, not self-hosted). Capture: 1, a folder copy (Mac only, GBs); 2, Playwright storage state (portable, KBs); 3, both (picked). Priorities: account safety, then portability, then fewest parts, then clean seams.

## Choice

A with capture 3 (owner, 11-25). After a run that signs in, the storage state is sealed and versioned in S3; a restore over an existing folder moves that folder aside, which is the local copy. Only the machine that holds a profile may save it, so a sign-in never forks; a signed-out state never becomes the newest version. The folder imports only the session-cookie table from autobrowse, so it can leave as a package.

## When to switch

When a second consumer needs it: move it into its own package.
