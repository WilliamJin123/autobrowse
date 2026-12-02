---
title: One HTTP error shape with a code; lists stay arrays
status: current
date: 2026-10-03
area: Run and change
replaces: []
replaced_by: []
covers: [src/ui/http.ts]
verified: b16131a
sources: [designs/2026-10-03-api-conventions.md]
---
## Problem

The HTTP API answered mistakes in several shapes, so callers parsed text.

## Options

RFC 9457 problem+json and a list envelope `{ items, next }` were rejected: the SPA and wren read `body.error` as a string and lists as arrays, and both would break for no gain.

## Choice

Every refusal is `{ error, code }`: `error` is the sentence a person reads, `code` is what a program branches on. Lists stay arrays; the next cursor goes in `Link`. Statuses follow HTTP: 501 for a setup gap (a retry will not fix it), 409 for a live session whose state refused. No automatic 405.

## When to switch

Not recorded.
