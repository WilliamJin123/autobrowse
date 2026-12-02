---
title: Every irreversible write answers sent, not sent or unknown
status: current
date: 2026-10-16
area: Trust
replaces: []
replaced_by: []
covers: [src/sites/verdict.ts, src/sites/send-journal.ts]
verified: b16131a
sources: [designs/2026-10-16-send-verdicts.md, designs/2026-11-02-typed-inputs-files-undo.md]
---
## Problem

wren read error text to guess whether a post or a message went out. A guess either sends twice or drops a send.

## Options

The model is Restate's own: one write per key, a journaled step, a terminal "did not happen". 11-02, re-reading a failed verify: on return of health (picked), not on a fixed timer.

## Choice

autobrowse owns the verdict. A keyed write answers `sent`, `not_sent` or `unknown` as its result, never as words in an error. The send journal, one file per key written whole, keeps whether the submit happened. A key with a final verdict answers it at once; `unknown` reruns only the verify read, never the write. An unclear end is settled by the route's verify read of the account's own recent objects; `absent` needs a full read. Only a person's "send again" makes a new key. No automatic repost (owner, 11-02).

## When to switch

Not recorded.
