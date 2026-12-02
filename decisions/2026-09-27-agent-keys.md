---
title: autobrowse enforces what each agent may touch; the client picks the key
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

Agents that use autobrowse should reach only their tools. The owner asked whose job that is.

## Options

A filter in the client was rejected: it is a suggestion, since an agent with the one bearer can call anything. The holder of the secrets is the only one that can refuse.

## Choice

autobrowse enforces and the client chooses, as with IAM. One key per agent names the sites, workflows and tools it may use and the verbs it may call; anything not named is refused, and every list the agent reads shows only what it may use. Keys are stored as hashes and shown once. autobrowse never guesses roles.

## When to switch

Not recorded.
