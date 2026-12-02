---
title: A failed call resumes on the page it stopped on, by call key
status: current
date: 2026-10-20
area: Workflows
replaces: []
replaced_by: []
covers: [src/browser/resume.ts]
verified: b16131a
sources: [designs/2026-10-20-batched-plans-and-resume.md]
---
## Problem

A durable call that failed mid-flow started again at step 1 on its retry, repeating screens a person or the run had already passed.

## Options

Restate-style replay of each act was rejected: after the browser closes, the page state is gone, so a replayed "skip" does nothing.

## Choice

Resume works through screens and the call key. One small file per call key that ended without success keeps the page it stopped on (origin and path; a query only when the caller chose it). The next try opens that page and the walk finds its screen. On by default when there is a key; used only on the same profile. A resumed try that fails in its own code without moving deletes the record, so the next try starts clean.

## When to switch

Not recorded.
