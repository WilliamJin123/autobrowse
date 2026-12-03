---
title: "Stored formats: additive changes, zod tolerant reads, one-off verified moves"
status: current
date: 2026-12-03
area: Run and change
replaces: []
replaced_by: []
covers: [src/runtime/sqlite.ts, src/files/store.ts, src/files/migrate.ts]
verified: 6f1331e
sources: [designs/2026-11-16-local-runner.md, designs/2026-10-20-files.md, William 2026-12-03 ("autobrowse card sure add it")]
---
## Problem

Three kinds of stored data change shape over time: the runner's SQLite file, sealed records (files, papers), and JSON files with a `v` tag (autotrack). None has a migration runner.

## Options

- A: additive only (picked). Runner tables are `CREATE TABLE IF NOT EXISTS`; records parse through zod, new fields `.optional()` or `.default()` (tolerant reader); a move is a one-off command that copies, reads each copy back byte for byte, then renames the old dir (never deletes).
- B: ordered migrations. `PRAGMA user_version` plus a numbered list run at open, the standard for SQLite. Needed at the first rename or type change; until then it is code with nothing to run.
- C: rebuild on change. Drop the runner file when its shape moves: the journal is short-lived, but in-flight runs and their waits are lost.

## Choice

A. The runner schema has not changed since it shipped on 11-16 (a subset of wren's `rt.*`, which owns real migrations). Records gain fields, never lose them. `files migrate` (papers into files) is the pattern for a move. Backfilled 12-03 from the code; the docs kept no comparison.

## When to switch

The first non-additive change to a runner table (a rename, a type, a dropped column): B in `sqlite.ts`.
