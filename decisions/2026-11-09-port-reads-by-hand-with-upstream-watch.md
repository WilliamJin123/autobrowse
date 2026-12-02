---
title: Reads from OpenCLI are ported by hand, and a weekly watch follows their files
status: current
date: 2026-11-09
area: Browser
replaces: []
replaced_by: []
covers: [src/sites/upstream.ts, src/sites/open/kit.ts]
verified: b16131a
sources: [designs/2026-11-09-opencli-audit.md, WA-1251, WA-1251.5, WA-1251.6]
---
## Problem

OpenCLI holds about 1,000 site reads, kept current by many users. This repo has a few. Its own runtime lacks sign-in, caps, pace, gates and per-account profiles, so it cannot run here as is.

## Options

A. Run OpenCLI as is, in the owner's Chrome: rejected, personal accounts and no caps. B. Port by hand and own the code (picked). C. Vendor their read commands behind a page shim: breadth at once, but writes cannot be shimmed and their row mapping cuts fields. D. Attach their CLI over CDP to our Chrome: only as an explore flag, never on the desk. The owner chose B on 2026-11-09.

## Choice

Priorities: no ban risk to an account, no secret leaves this repo, keep every field, most sites for least upkeep. Each ported route carries `ported: "clis/<site>/<file>@<sha>"`. A weekly desk job clones their repo blobless, diffs each ported file since its sha and opens one task per changed file. Every port gets a live test, because their endpoints can fail here. Each host with a public API is its own open site, so its caps, pace and errors are the host's; a host that bot-checks plain clients is read through its own page. Writes are never taken from them: their endpoints and success checks are a reference, run through our hands, caps and gates. All reads go through the facade.

## When to switch

Not recorded.
