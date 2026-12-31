---
title: "Act journal: replay of agent code, at-most-once acts, a halt on an unclear act"
covers: [src/browser/code.ts, src/browser/attempt.ts]
verified: 259e14c7
---
## In one line

The agent's `code` runs again from the top on each retry. Saved reads replay from a journal, and finished acts are skipped. An act that started but never finished halts the run until the agent says `ran` or `redo`.

## The pattern

Durable execution by replay: deterministic code re-runs, and each side effect is looked up in a journal by a key, so done work is not done twice. A write-ahead mark (`started`) before the effect splits "never ran" from "may have run". The second case cannot be settled by code, so it goes to a person or the agent: at-most-once. Reference: [Temporal, event history replay](https://docs.temporal.io/workflow-execution/event).

## How it works here

1. **Run.** `runCode()` in `src/browser/code.ts` runs the code in `node:vm`, with string eval and wasm off. The sync part has a 5 s timeout. A run has at most 20,000 calls (`MAX_CALLS`) and an optional deadline.
2. **Key.** Each call's key is `[call, args, wanted URL]` + `#n`, where `n` counts the same key in this run. Inside `fp.each` the key gets the tab's prefix. Same code, same page, same order: same keys.
3. **Reads** (`read`, `has`, `records`, `json`): a saved answer replays with no page work. The first call with no saved answer runs live.
4. **Effect acts** (click, press, script) in `effectAct()`:
   - `done`: skip it, and move to the URL it led to (`to`);
   - none: save `started`, act, then save `done {from, to}`;
   - the act throws: save `failed`; the next run tries it again;
   - `started` only: the last run died mid-act. Stop with "may have run: look at the page", unless `started` is `ran` (count it done) or `redo` (act again).
   - an irreversible act in a durable call also has `flow.ts`'s own mark, by goal and order: once begun, a retry stops there. A skipped one still counts in that order (`FlowPage.skipped`), so the next act with the same goal runs.
5. **View acts** (hover, fill, select, upload, `{view: true}`) change only the page, so they are queued, not journaled. A live call after a skip opens `wanted` and plays the queue, so the page matches what the code expects.
6. **Store.** `fileCodeStores()` in `src/browser/attempt.ts`: one append-only JSONL per durable call and scope under `<artifacts>/code-calls/`, mode 0600. Each `set` appends one line before the next step, so `started` is on disk before the act. Files are deleted after 7 days (`KEEP_MS`). Explore keeps its own file per session and plan. A compiled run with no call key keeps the journal in memory, so it does not survive a crash.

## Edge cases

- **Torn line.** A crash mid-append leaves a partial last line. Only that line is lost: each line parses on its own, and the next mark starts a new line. Before 12-02 the next mark merged into the torn line and every later line was dropped, so a lost `done` ran an act twice.
- **Changed code.** An edit to an act's args, or to the URL it runs on, gives it a new key. It runs again, even if it was `done` under the old key.
- **Changed page.** A saved read replays even if the site changed since. Reads are fresh only on a new call key.
- **`vm` is not a security boundary.** The agent writes this code; model code from a page goes to the [extractor sandbox](sandboxed-extractors.md) instead.
- **Async time.** The 5 s vm timeout covers only sync code. A slow loop of awaited calls stops at the call cap or the deadline.
- **Same act twice on purpose.** Two same clicks on one URL get `#0` and `#1`, so both run once.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Unified workflow system; agent-written loops with keyed at-most-once acts](../decisions/2026-10-29-one-workflow-system.md)
<!-- /used-by -->
