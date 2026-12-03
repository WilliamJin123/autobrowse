---
title: "Human-in-the-loop sign-in step: rerun headed with notify"
status: current
date: 2026-11-10
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/flow.ts]
verified: 003690d
sources: [designs/2026-11-10-person-step.md, WA-1028]
---
## Problem

Some sign-in steps need a person (phone tap, code they hold). Headless can't show the page.

## Options

C picked: runner reruns headed. Others in the doc.

## Choice

Rerun headed with the live view toast and Dock bounce: one seam, callers unchanged. Five-minute window; longer holds the profile lock. A person's step sets no hold on timeout; the 12 h hold is only for a refused sign-in.

## When to switch

Not recorded.
