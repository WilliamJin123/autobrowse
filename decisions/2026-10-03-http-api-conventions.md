---
title: "HTTP errors as { error, code }; lists as bare arrays"
status: current
date: 2026-10-03
area: Run and change
replaces: []
replaced_by: []
covers: [src/ui/http.ts]
verified: 259e14c7
sources: [designs/2026-10-03-api-conventions.md]
---
## Problem

The API returned errors in several shapes, so callers parsed text.

## Options

- RFC 9457 problem+json and `{ items, next }` envelopes: rejected; the SPA and wren read `body.error` as a string and lists as arrays.

## Choice

Every error is `{ error, code }`: a human message and a machine code. Lists stay arrays; the pagination cursor goes in the `Link` header. Status codes per HTTP: 501 for setup gaps (not retryable), 409 when a live session's state refuses. No automatic 405.

## When to switch

Not recorded.
