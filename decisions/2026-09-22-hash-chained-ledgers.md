---
title: Ledgers are hash-chained files; runs are kept for good
status: current
date: 2026-09-22
area: Observability
replaces: []
replaced_by: []
covers: [src/runs/log.ts]
verified: b16131a
sources: [designs/2026-09-22-observability.md, designs/2026-09-30-runs-and-walks.md]
---
## Problem

The owner asked whether the agent loop is durable and traced, and whether credential use should be signed. An edited ledger row would go unseen.

## Options

Signatures or zero-knowledge proofs on credential use were rejected: the one reader of the store would also hold the key. The agent loop stays out of the durable runtime: a live browser cannot be replayed.

## Choice

Ledgers are JSONL files where each row carries the hash of the row before; `autobrowse ledger verify` names the first row that does not fit. Audit (secret uses), spend (gate decisions), agent steps and runs sit on it. Each explore session is one chained file per run, kept for good, with every command, its cost to the caller and every act with its page. The journal is resume state and goes on close; the run stays. Walks and the token report read the runs.

## When to switch

Not recorded.
