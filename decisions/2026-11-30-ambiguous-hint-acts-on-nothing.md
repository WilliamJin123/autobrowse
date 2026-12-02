---
title: "Strict locator: ambiguous hint fails with candidates"
status: current
date: 2026-11-30
area: Browser
replaces: []
replaced_by: []
covers: [src/explore/target-matches.ts]
verified: b16131a
sources: [designs/2026-11-10-pinchtab-audit.md, WA-1468]
---
## Problem

`locate()` silently took the first match of a vague hint. Acts could hit the wrong control, and the miss metric never fired.

## Options

From the PinchTab audit (11-11): refs (A, invalidated by any later snapshot), D (count misses first). 11-30: owner chose his own version of Q1.

## Choice

Strict locator: a plain hint matching more than one control acts on none and returns every match: aria line with ref, row text, HTML, `nth`. The agent picks. Refs, marks and `nth` are already unique and pass.

## When to switch

Not recorded.
