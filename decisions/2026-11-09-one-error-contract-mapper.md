---
title: "Error mapper: one contract {code, hint, retryable}, sysexits exit codes"
status: current
date: 2026-11-09
area: Run and change
replaces: []
replaced_by: []
covers: [src/errors.ts]
verified: 259e14c7
sources: [designs/2026-11-09-opencli-audit.md, WA-1251.1]
---
## Problem

Forty error classes, no common shape; agents parsed error text. The wren seam's access codes couldn't change.

## Options

- A. Mapper in `src/errors.ts`; HTTP and seam codes unchanged: picked.
- B. `AutobrowseError` base class: touches 40 classes, same wire.
- C. OpenCLI's code list: breaks the wren seam.

## Choice

Any error maps to `{code, message, hint, retryable, outcome?, status}`. CLI prints one JSON line and exits sysexits-style: 2 bad input, 66 not found, 69 site failed, 70 guard stopped, 75 try later, 77 no access, 78 not set up. `outcome: "unknown"` marks a write that may have landed.

## When to switch

B can follow class by class as each is touched.
