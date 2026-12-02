---
title: "Durable execution: journaled handler turns on one SQLite file, one dispatcher per file"
covers: [src/runtime/sqlite.ts, src/runtime/dispatcher.ts, src/runtime/index.ts]
verified: 711b8ca
---
## In one line

A handler's steps are kept in a journal. After a crash, a fresh attempt replays the journal and runs only the steps that never finished. One process per SQLite file runs turns; a pid row picks it.

## The pattern

Durable execution: each side effect runs in a named step whose result is saved before the handler sees it. A rerun replays saved results in order, so the code after a crash continues where it stopped. A step runs at least once; a lost answer reruns it. Reference: [Restate, what is durable execution](https://restate.dev/what-is-durable-execution/).

## How it works here

1. **Same code as wren.** `src/runtime/core/turn.ts` is a verbatim copy of wren's `packages/runtime/src/pg/turn.ts` (its header names the commit). Handlers import the Restate SDK types (`ctx.run`, `ctx.sleep`, `TerminalError`); the runner implements them. No Restate server runs.
2. **Store.** `sqliteStore()` in `src/runtime/sqlite.ts`: one file, `node:sqlite`, WAL mode, `busy_timeout` 5 s. Tables are a subset of wren's `rt.*`: `invocations`, the journal, state, awakeables, `runners`. Every write is one `BEGIN IMMEDIATE` transaction.
3. **Submit.** `POST /{svc}[/{key}]/{handler}` with an `idempotency-key` header goes through `doorFetch()` (`src/runtime/door.ts`), a `fetch` that speaks wren's door routes to the store. A second submit with the same key answers the first invocation's id.
4. **Pick the dispatcher.** `startRunner()` in `src/runtime/index.ts` calls `takeOver(name)`. It reads the `runners` row: a live other pid (`process.kill(pid, 0)`) keeps it, so this process only submits. Otherwise this pid takes the row and sets every `running` invocation back to `pending`. A loser tries again every `takeOverMs` (5 s).
5. **Claim.** `Dispatcher.loop()` (`src/runtime/dispatcher.ts`) calls `claim()`: due `pending` or `suspended` rows, and `running` rows whose lease ran out. Each claim sets `attempt = attempt + 1` and `lease_until = now + 60 s` (`DEFAULT_LEASE_MS`). Up to 8 turns at once.
6. **Exclusive keys.** A virtual object's exclusive handler runs one at a time per key, oldest first; the claim SQL skips the others.
7. **Run a turn.** `runTurn()` loads the journal and replays it through the handler. Each op takes the next `seq`. A journal entry of another kind or name is non-determinism: the invocation pauses. New entries are buffered and flushed in order with the next `ctx.run` result, before the handler sees it.
8. **Fence.** Each flush and each lease renewal checks `attempt` and `status = 'running'` in its `UPDATE`. If the row moved on (a newer attempt holds it), it throws `Fenced` and the old turn stops writing.
9. **Renew.** Each loop renews the lease of every turn it runs, before it claims. A Mac that slept past a lease renews its own turns before it can see them as lapsed.
10. **Sleep and retry.** A `ctx.sleep` under 1 s (`localWaitMs`) waits in the turn; a longer one suspends the row with a `run_at`. A failed turn retries with backoff: 500 ms × 2ⁿ, at most 60 s, 70 tries, then pauses (`SERVER_RETRY`).
11. **Wake.** A commit in this process wakes the loop at once. A submit from another process (the CLI) is seen on the next poll, at most 250 ms (`pollMs`).

## Edge cases

- **A second process on one file.** `takeOver` refuses it while the holder lives; it only submits. Why a pid lock: [SQLite runner](../decisions/2026-11-16-local-sqlite-runner.md).
- **Holder crashed.** Its pid is dead, so the next `takeOver` wins and requeues its `running` rows. Their journals make the rerun safe.
- **pid reuse.** A dead holder's pid reused by an unrelated process reads as alive. Nothing dispatches until that process ends.
- **At least once.** A `ctx.run` whose result was not flushed runs again. Writes to sites carry their own guard: [idempotency keys](idempotency-keys.md).
- **CLI with the desk down.** `localIngress()` opens the file and submits; the runner that next holds the lock runs it.
- **Calls from wren's door.** The desk's pull worker runs those handlers whole with a plain `ctx`, no journal. This runner holds only local calls.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Embedded durable runtime: wren's turn code on node:sqlite, in-process](../decisions/2026-11-16-local-sqlite-runner.md)
- [Long-polling worker: the desk claims calls from wren's door](long-polling-worker.md) (note)
<!-- /used-by -->
