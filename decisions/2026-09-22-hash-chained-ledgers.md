---
title: "Tamper-evident ledgers: hash-chained JSONL; runs retained forever"
status: current
date: 2026-09-22
area: Observability
replaces: []
replaced_by: []
covers: [src/runs/log.ts]
verified: 259e14c7
sources: [designs/2026-09-22-observability.md, designs/2026-09-30-runs-and-walks.md]
---
## Problem

The owner asked whether the agent loop is durable and traced, and whether credential use should be signed. An edited ledger row went unseen.

## Options

- Signatures or ZK proofs on credential use: rejected; the store's only reader would hold the key.
- Agent loop in the durable runtime: rejected; a live browser can't be replayed.

## Choice

Append-only JSONL; each row carries the previous row's hash ([hash chain](../how-it-works/hash-chain.md)), and `autobrowse ledger verify` names the first bad row (not yet in run files). Ledgers: audit (secret use), spend (gate decisions), agent steps, runs. Each explore session is one chained run file (commands, caller cost, acts with page), kept forever. The journal is resume state, deleted on close.

## When to switch

Not recorded.
