---
title: "Idempotent writes: sent / not_sent / unknown, via send journal and read-after-write"
status: current
date: 2026-10-16
area: Trust
replaces: []
replaced_by: []
covers: [src/sites/verdict.ts, src/sites/send-journal.ts]
verified: 711b8ca
sources: [designs/2026-10-16-send-verdicts.md, designs/2026-11-02-typed-inputs-files-undo.md]
---
## Problem

wren parsed error text to guess whether a post went out. A guess either double-sends or drops a send.

## Options

- Modeled on Restate: one write per key, a journaled step, a terminal "did not happen".
- 11-02, re-checking a failed verify: on health recovery (picked), not on a fixed timer.

## Choice

autobrowse owns the verdict: a keyed write returns `sent`, `not_sent` or `unknown` as a result, never error text. The send journal ([idempotency keys](../how-it-works/idempotency-keys.md)) records whether the submit happened. A final verdict replays at once; `unknown` reruns only the verify read, never the write. The verify reads the account's own recent objects; `absent` needs a full read. Only a human "send again" mints a new key. No automatic repost (owner, 11-02).

## When to switch

Not recorded.
