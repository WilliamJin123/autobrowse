---
title: "Hub queue feeds: one Zod schema in autobrowse, a copy in careers, a drift test"
status: current
date: 2026-12-06
area: Hub
replaces: []
replaced_by: []
covers: [feed/queue-feed.mjs, feed/gen.mjs, native/overlay/src/hub_mac.rs]
verified: 259e14c
sources: [WA-1467, commit ce23c634]
---
## Problem

The hub draws every feed with one row view. The feed shape lived only in hub.html and in each writer. The failed and reviewer feeds sent bare rows (no columns, icon or state). The hub fell back to numbered "In line" rows, and nothing said why.

## Options

- A. An npm package `@william_jin/queue-feed`: one source, but a publish for each field change.
- B. Zod in autobrowse `feed/queue-feed.mjs`; careers keeps a byte copy; a careers test fails when the copy drifts. Picked.
- C. JSON Schema only: no runtime types, and the writer gets no field path on a bad row.

Ranked by: a bad feed fails at the writer, one source of truth, no publish step.

## Choice

B. `feed/gen.mjs` writes `queue-feed.schema.json` from the Zod source; `--check` fails when it is stale. careers `writeFeed` checks each feed before it writes; a bad one is not written, and the log names the first field path. The host (`hub_mac.rs` `feed_problem`) checks each `v: 1` feed against the generated JSON Schema and shows the first problem in the feed's place. Unknown fields pass through. `title` is optional (the hub shows its fallback word); an icon that is not a `data:` URI is skipped by the hub, so the schema allows it.

## When to switch

A third repo writes feeds: publish the package (A).
