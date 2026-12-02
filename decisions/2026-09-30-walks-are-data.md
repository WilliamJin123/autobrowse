---
title: A walk is plain JSON data that one interpreter runs
status: current
date: 2026-09-30
area: Workflows
replaces: []
replaced_by: []
covers: [src/walks/spec.ts, src/walks/flow.ts, src/walks/build.ts]
verified: b16131a
sources: [designs/2026-09-30-runs-and-walks.md, designs/2026-10-05-teach-mode.md, designs/2026-10-23-cut-runs.md]
---
## Problem

The owner wanted fixed workflows to come out of runs that reached their goal (the sign-ins a session did by hand in explore), with no hand-written code per site.

## Options

10-05, teach: walks over record plus compile. Walks are data, so they pack, diff and run with no model; compile writes code a buyer must trust. 10-23, cut: extend walks, not compile; JSON with a schema, not a text grammar with a parser to own.

## Choice

A walk is the screens a goal passes through on a site, each known by URL shape and landmarks, each with its ops. It is built from runs that reached the goal and run by one interpreter as a screens walk: the page decides which screen comes next, so another branch adds a screen, not a script. One JSON file per walk, editable by a person. Teach turns one run by hand into a walk; a cut file splits one run into several.

## When to switch

Not recorded.
