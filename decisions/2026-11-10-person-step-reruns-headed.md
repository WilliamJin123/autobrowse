---
title: "Human-in-the-loop sign-in step: rerun headed with notify"
status: current
date: 2026-11-10
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/flow.ts]
verified: 259e14c7
sources: [designs/2026-11-10-person-step.md, WA-1028]
---
## Problem

Some sign-in steps need a person (phone tap, code they hold). Headless can't show the page.

## Options

C picked: runner reruns headed. Others in the doc.

## Choice

Rerun headed with the live view toast: one seam, callers unchanged. Five-minute window; longer holds the profile lock. A person's step sets no hold on timeout; holds are only for a failed sign-in.

## When to switch

Not recorded.
