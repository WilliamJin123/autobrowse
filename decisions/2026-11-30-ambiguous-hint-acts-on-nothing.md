---
title: A hint that matches two controls acts on neither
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

`locate()` picked the first match of a vague hint without a word. An act could land on the wrong control, and the miss count meant to show this could never fire.

## Options

From the PinchTab audit (11-11): refs (option A, wiped by any later snapshot), and D, count the misses first. On 11-30 the owner chose his own version of Q1.

## Choice

On a plain hint that names more than one control, explore acts on none and answers every match in the forms the agent reads: an aria line with its ref, the row's text, the HTML and `nth`. The agent picks. Refs, marks and `nth` already name one control and pass.

## When to switch

Not recorded.
