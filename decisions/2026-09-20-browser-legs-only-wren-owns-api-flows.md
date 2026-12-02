---
title: "Service boundary: browser legs here, API and data flows in wren"
status: replaced
date: 2026-09-20
area: Runtime and jobs
replaces: []
replaced_by: [2026-09-21-site-facade-api-first-browser-fallback]
covers: []
verified: b16131a
sources: [designs/2026-09-20-boundary-review.md, "owner's rule, 2026-09-20"]
---
## Problem

The `domain` workflow ran 14 steps here; 10 were plain API calls (DNS, directory, mail). API, email, DB and enrichment flows sat in a browser repo.

## Options

- Move API steps to wren; keep browser legs behind a service contract: picked.
- Keep the workflow whole here: rejected; API work belongs in wren (owner's rule).
- Delete the API clients and the old workflow: rejected 09-21; kept as reference.

## Choice

Deterministic API work and email, DB and enrichment flows go to wren. This repo exposes named services: `browser` (legs with no API: a purchase, a console button, an OAuth consent; plus a generic `flow`) and `sites` (the facade). Needs-a-person and broken-flow end with distinct terminal codes and artifacts. The contract is service and handler names over HTTP; no wren import.

## When to switch

Replaced 09-21: the site facade put each site's API leg beside its browser leg, so the caller never picks.
