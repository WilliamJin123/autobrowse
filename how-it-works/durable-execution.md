---
title: "Durable execution: journaled handler turns on one SQLite file or durable's Postgres"
covers: [src/runtime/index.ts, src/runtime/pg.ts, src/app/worker.ts]
verified: 259e14c7
---
## In one line

A handler's steps are kept in a journal. After a crash, a fresh attempt replays the journal and runs only the steps that never finished. `runtime: sqlite`: one process per SQLite file runs turns; a pid row picks it. `runtime: door`: the worker runs them on durable's Postgres store.

## The pattern

Durable execution: each side effect runs in a named step whose result is saved before the handler sees it. A rerun replays saved results in order, so the code after a crash continues where it stopped. A step runs at least once; a lost answer reruns it. Reference: [Restate, what is durable execution](https://restate.dev/what-is-durable-execution/).

## How it works here

1. **One package.** The turn, store, dispatcher and door come from `@william_jin/durable` ([package](../decisions/2026-12-09-durable-queue-package.md)); `src/runtime/index.ts` re-exports them. wren imports the same package. Handlers import the Restate SDK types (`ctx.run`, `ctx.sleep`, `TerminalError`) through `src/runtime/sdk.ts`; the runner implements them. No Restate server runs.
2. **Store.** `sqliteStore()` from `@william_jin/durable/sqlite`: one file, `node:sqlite`, WAL mode, `busy_timeout` 5 s. Tables: `invocations`, the journal, state, awakeables, `handlers`, `runners`. Every write is one `BEGIN IMMEDIATE` transaction.
3. **Submit.** `POST /{svc}[/{key}]/{handler}` with an `idempotency-key` header goes through `doorFetch()`, a `fetch` that speaks Restate's ingress routes to the store. A second submit with the same key answers the first invocation's id.
4. **Pick the dispatcher.** `startRunner()` (package `./sqlite`) calls `takeOver(name)`. It reads the `runners` row: a live other pid (`process.kill(pid, 0)`) keeps it, so this process only submits. Otherwise this pid takes the row and sets its services' `running` invocations back to `pending`. A loser tries again every `takeOverMs` (5 s).
5. **Claim.** `Dispatcher.loop()` calls `claim()`: due `pending` or `suspended` rows, and `running` rows whose lease ran out. Each claim sets `attempt = attempt + 1` and `lease_until = now + 60 s` (`DEFAULT_LEASE_MS`). Up to 8 turns at once.
6. **Exclusive keys.** A virtual object's exclusive handler runs one at a time per key, oldest first; the claim SQL skips the others.
7. **Run a turn.** `runTurn()` loads the journal and replays it through the handler. Each op takes the next `seq`. A journal entry of another kind or name is non-determinism: the invocation pauses. New entries are buffered and flushed in order with the next `ctx.run` result or the outcome, before the handler sees it.
8. **Fence.** Each flush and each lease renewal checks `attempt` and `status = 'running'` in its `UPDATE`. If the row moved on (a newer attempt holds it), it throws `Fenced` and the old turn stops writing.
9. **Renew.** Each loop renews the lease of every turn it runs, before it claims. A Mac that slept past a lease renews its own turns before it can see them as lapsed.
10. **Sleep and retry.** A `ctx.sleep` under 1 s (`localWaitMs`) waits in the turn; a longer one suspends the row with a `run_at`. A failed turn retries with backoff: 500 ms × 2ⁿ, at most 60 s, 70 tries, then pauses (`SERVER_RETRY`).
11. **Wake.** A commit in this process wakes the loop at once. A submit from another process (the CLI) is seen on the next poll, at most 250 ms (`pollMs`).

### `runtime: door` (this Mac, since 12-21)

1. **Store.** durable's Postgres, db `durable`, schema `rt`, shared with careers ([card](../decisions/2026-12-21-runs-on-durable-door.md)). The turn code is the same package's `/pg` build.
2. **Submit.** The CLI posts the same Restate ingress routes to durable's door (127.0.0.1:4780) with DURABLE_DOOR_TOKEN. No file opens.
3. **Claim.** The worker's `Dispatcher` claims rows of its own services only (`lane.only`), up to 4 at once, on a 4-connection pool. Leases use Postgres `now()`; due times are judged by the claiming process's clock. No pid lock: claims are leased rows, so two workers never run one turn.
4. **Wake.** A submit fires `NOTIFY rt_wake`; the dispatcher `LISTEN`s, so a run starts without a poll.
5. **Pause.** A `rt.pauses` row on namespace `autobrowse` (or one service) holds rows at claim: `durable jobs pause autobrowse "why"`. A run in hand finishes its turn.

## Edge cases

- **A second process on one file.** `takeOver` refuses it while the holder lives; it only submits. Why a pid lock: [SQLite runner](../decisions/2026-11-16-local-sqlite-runner.md).
- **Holder crashed.** Its pid is dead, so the next `takeOver` wins and requeues its `running` rows. Their journals make the rerun safe.
- **pid reuse.** A dead holder's pid reused by an unrelated process reads as alive. Nothing dispatches until that process ends.
- **At least once.** A `ctx.run` whose result was not flushed runs again. Writes to sites carry their own guard: [idempotency keys](idempotency-keys.md).
- **CLI with the worker down.** sqlite: `ingress()` (`src/app/client.ts`) opens the file and submits; the runner that next holds the lock runs it. door: the door keeps the row; the CLI says after 10 s that no worker runs it.
- **Door down or stalled.** A dead door fails a CLI call at once; a stalled one holds it (a job send gives up after 2 min, a peek after 10 s). The worker's turns in hand finish, because it talks to the database, not the door.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Embedded durable runtime: wren's turn code on node:sqlite, in-process](../decisions/2026-11-16-local-sqlite-runner.md)
<!-- /used-by -->
