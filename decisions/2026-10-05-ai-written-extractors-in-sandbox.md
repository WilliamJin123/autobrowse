---
title: "LLM-generated list extractors, run in a network-isolated sandbox"
status: current
date: 2026-10-05
area: Workflows
replaces: []
replaced_by: []
covers: [src/agent/records.ts, src/browser/records.ts]
verified: 259e14c7
sources: [designs/2026-10-05-records-and-ai-steps.md]
---
## Problem

Row extraction (search results, an ad library) must run with no model on later runs, and handle pages a selector list can't: rows split across siblings, dates in attributes.

## Options

- Declarative selector spec: can't read those pages.
- LLM-written code judged by a check: picked (owner's ask).
- A codegen library: only its loop was taken (write, run, check, feed the error back).

## Choice

The LLM reads rows off the page text, then writes an extractor from a DOM skeleton. The page's markup is loaded into a headless browser with no egress: no signed-in page, no cookies, no network ([sandboxed extractors](../how-it-works/sandboxed-extractors.md)). The code is kept only if its rows pass the check and include most of the rows the model saw. Heal lives in the walk runner: swapping the code is the whole fix.

## When to switch

Not recorded.
