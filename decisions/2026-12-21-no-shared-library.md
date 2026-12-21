---
title: "No shared library: traces stay on the machine; the registry is filled by hand"
status: current
date: 2026-12-21
area: Workflows
replaces: [2026-10-24-shared-library-on-by-default]
replaced_by: []
covers: [src/workflows/registry.ts]
verified: 3cd7235c
sources: [designs/2026-10-24-shared-library.md]
---
## Problem

The shared library sent scrubbed traces and proven flows to Wren's ingest (share.wrenautomation.com). Wren retired on 2026-12-20: the ingest, Presidio pass and gate had no home.

## Options

- Move the ingest to a new host: rejected. One install sends; nothing needs pooling.
- Keep the queue on disk with no sender: rejected. It fills a folder no one reads.
- Remove the share path: chosen.

## Choice

No trace or flow leaves the machine. The scrub, queue, sender, Presidio pass, gate and `autobrowse share` are gone. A failure trace still keeps its secrets scrub (`src/browser/trace-secrets.ts`). The registry stays: `workflows add` reads it, the weekly probe re-proves flows with a `.plan.json`.

## When to switch

A second install that runs flows this one lacks.
