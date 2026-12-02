---
title: "Scoped agent API keys, enforced server-side (IAM-style)"
status: current
date: 2026-09-27
area: Trust
replaces: []
replaced_by: []
covers: [src/access/keys.ts]
verified: b16131a
sources: [designs/2026-09-27-agent-access.md]
---
## Problem

Each agent should reach only its tools. The owner asked whose job that is.

## Options

- Client-side filter: rejected; any agent holding the bearer can call anything.
- Server-side enforcement: picked; only the secret holder can refuse.

## Choice

Server enforces, client picks the key. One key per agent lists its allowed sites, workflows, tools and verbs; default deny; list endpoints show only what is allowed. Keys stored hashed, shown once. No role inference.

## When to switch

Not recorded.
