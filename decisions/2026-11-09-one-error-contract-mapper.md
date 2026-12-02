---
title: One mapper turns any thrown error into one contract with a code, hint and exit code
status: current
date: 2026-11-09
area: Run and change
replaces: []
replaced_by: []
covers: [src/errors.ts]
verified: b16131a
sources: [designs/2026-11-09-opencli-audit.md, WA-1251.1]
---
## Problem

Forty error classes had no common shape, so an agent had to read error text to decide what to do. Any change had to leave the wren seam's access codes alone.

## Options

A. Extend what exists: a mapper in `src/errors.ts`, HTTP codes and the wren seam's access codes unchanged (picked). B. One `AutobrowseError` base class: touches 40 classes, same wire as A. C. OpenCLI's code list: breaks the wren seam.

## Choice

Priorities: no change on the wren seam, an agent branches on one field, least churn. Any error maps to `{code, message, hint, retryable, outcome?, status}`. The CLI prints one JSON line and exits by class, in the sysexits style: 2 bad input, 66 not found, 69 the site failed, 75 try later, 77 no access, 78 not set up. `outcome: "unknown"` marks a write that may have gone through.

## When to switch

B can follow class by class, as a class is touched.
