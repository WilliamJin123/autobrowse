---
title: A model writes each list extractor as code, run in a sealed sandbox
status: current
date: 2026-10-05
area: Workflows
replaces: []
replaced_by: []
covers: [src/agent/records.ts]
verified: b16131a
sources: [designs/2026-10-05-records-and-ai-steps.md]
---
## Problem

Reading rows off a page (search results, an ad library) must run with no model on later runs, and must handle pages a selector list cannot: rows split across siblings, dates in attributes.

## Options

- A declarative selector spec: cannot read those pages.
- Code a model writes and a check judges (picked; owner asked for it).
- A code-generation library: only its loop idea was taken (write, run, check, feed the error back).

## Choice

A model reads the rows by eye, then writes an extractor from a skeleton of the DOM. The page's markup is copied into a headless browser that refuses every request, so the code never runs in a signed-in page and has no cookies or network; a word list would miss computed names. The code is kept only when its rows pass the check and include the rows the eye saw. Heal lives in the walk runner: swapping the code is the whole fix.

## When to switch

Not recorded.
