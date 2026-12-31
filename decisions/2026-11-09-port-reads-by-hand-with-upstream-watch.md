---
title: "Hand-ported OpenCLI reads, pinned by sha, weekly upstream diff"
status: current
date: 2026-11-09
area: Browser
replaces: []
replaced_by: []
covers: [src/sites/upstream.ts, src/sites/open/kit.ts]
verified: 259e14c7
sources: [designs/2026-11-09-opencli-audit.md, WA-1251, WA-1251.5, WA-1251.6]
---
## Problem

OpenCLI has ~1,000 maintained site reads; this repo had a few. Its runtime lacks sign-in, caps, pacing, gates and per-account profiles.

## Options

- A. Run OpenCLI as-is in the owner's Chrome: personal accounts, no caps.
- B. Port by hand, own the code: picked (owner, 11-09).
- C. Vendor reads behind a page shim: writes can't be shimmed; field mapping drops data.
- D. Attach their CLI over CDP: explore flag only, never on the desk.

## Choice

Each port carries `ported: "clis/<site>/<file>@<sha>"`. A weekly worker job blobless-clones upstream, diffs each ported file since its sha, opens one task per change. Every port gets a live test. Each public-API host is its own open site (own caps, pace, errors); hosts that bot-check plain clients are read via their page. Writes are never ported, only used as reference. All reads go through the facade.

## When to switch

Not recorded.
