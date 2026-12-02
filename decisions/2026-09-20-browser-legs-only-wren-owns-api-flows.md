---
title: This repo keeps the browser legs; wren owns API, email and enrichment flows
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

The `domain` workflow ran fourteen steps here, and ten were plain API calls (DNS, directory, mail). API work and email, database and enrichment flows have no browser in them, yet they sat in a browser repo and would have shipped with it.

## Options

Move the API steps to wren; this repo keeps only the browser legs, called over a service contract (picked). Leave the workflow here whole: rejected by the owner's rule, since API work belongs in wren. Delete the API clients and the old workflow: rejected on 2026-09-21; they stay as a hand-written reference to copy.

## Choice

Anything an API did deterministically, and any email, database or enrichment flow, was to live in wren. This repo exposed browser work as named services: `browser` for the legs that have no API (a purchase, a console button, an OAuth consent) plus a generic `flow` by name, and `sites` for the facade. A person needed or a broken flow ends the call with a distinct terminal code and its artifacts. The service and handler names are the contract wren calls. Nothing was deleted: the old `domain` workflow and its clients stay as presets. No wren import here; the wren client is only an HTTP contract.

## When to switch

Replaced 09-21: the site facade put each site's official API leg in this repo, beside its browser leg, so a caller never picks. Later workflows (inbox-fleet) call APIs here too.
