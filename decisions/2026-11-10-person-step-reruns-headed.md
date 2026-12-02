---
title: A sign-in step only a person can answer reruns headed
status: current
date: 2026-11-10
area: Browser
replaces: []
replaced_by: []
covers: [src/browser/flow.ts]
verified: b16131a
sources: [designs/2026-11-10-person-step.md, WA-1028]
---
## Problem

Some sign-in steps need a person: a phone tap, a code only they hold. A headless run cannot show them the page.

## Options

Option C picked (the runner reruns headed). The other options are in the doc.

## Choice

C. The runner reruns the flow headed, with the live view's toast and Dock bounce: one seam, and callers do not change. The person has five minutes; longer keeps the profile locked. A person's step sets no hold at any time-out; the 12 h hold is only for a refused sign-in.

## When to switch

Not recorded.
