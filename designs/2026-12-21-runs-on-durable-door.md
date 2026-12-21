# autobrowse runs on the durable door (this Mac)

Status: built (WA-1838.5), cut over 12-21. Owner: William.

William (12-21): "B. i agree can we just fold it into the durable door, maybe have a separate queue topic, and also maybe pause anything".

## Goal

On William's Mac, one job system: durable's Postgres store behind the door at 127.0.0.1:4780. autobrowse's runs go into it as their own namespace, `autobrowse`, beside `careers` and `embedded-jobs`. One command pauses a namespace. npm users keep the SQLite file and need no Postgres.

## Before

- Two copies of one engine (`@william_jin/durable`). durable: Postgres db `durable`, ~1,960 runs a day (careers). autobrowse: SQLite `~/.config/autobrowse/runner.sqlite`, ~65 a day.
- The desk (launchd) took site calls from wren's door (gone 12-20) and held the SQLite dispatch and 3 timers. It cannot start now. `autobrowse job start` stays pending.
- autobrowse runs had no pause, no dead letters, no schedules. The host agent's Chrome budget did not see them.

## Functional requirements

1. Users can start a workflow run, a site call or a job from the CLI, and it runs on the Mac's durable store.
2. Users can pause all autobrowse work with one command, and resume it.
3. npm users run autobrowse with no Postgres, as today.

## Non-functional requirements

| Row | Number | Measured or guessed | Source |
|---|---|---|---|
| Load | ~65 invocations a day, peak 76 (12-08..12-21); 95% are `Compiled/status` reads; ~1 workflow run a day | measured | `runner.sqlite` invocations by day |
| Latency | status read p50 < 100 ms, p99 < 1 s; a run starts < 2 s after submit | guessed | NOTIFY wake on `rt_wake`; measured after cutover |
| Cost ceiling | $0 a month: same Postgres, same Mac, no new service | measured | no new process but the desk, which ran before |
| Durability | no journaled step lost while the Mac's disk lives; the local Postgres has no backup (same as the SQLite file today) | measured | `pg-offsite.sh` copies only old wren prod dumps |
| Recovery | desk restart by launchd < 10 s; calls wait in Postgres while it is down | guessed | launchd KeepAlive |
| Growth | ~25k invocations and ~70k journal rows in 12 months (1,145 and 6,857 in 35 days); careers' 146k rows grow first | measured | row counts 12-21 |
| Writers | `durable-door` (4 connections), `durable-schedules` (2), the host agent through the door; new: the desk dispatcher (up to 4) and CLI calls through the door | measured | `pg_stat_activity` on db `durable`, 12-21 |
| Readers | none in bulk: no backup or index job reads db `durable`; `psql` and the `durable` CLI by hand | measured | `pg_stat_activity`, launchd list |
| Blast radius | Postgres stalls: the door, host agent (careers) and desk wait. The desk stalls: only autobrowse runs wait. The door stalls: CLI queue calls and every schedule tick (careers' too) wait. CLI work that never queues (explore, `site call`, login) runs on | measured (desk, door); guessed (Postgres) | stall test below |
| Alert | the CLI says after 10 s that no dispatcher runs the call; `autobrowse doctor` reports the desk down | guessed | `patient()` in `src/app/cli.ts` |

## Options for how the desk runs autobrowse's rows

- **A. The pg `Dispatcher`, direct to db `durable`, journaled turns (chosen).** Object state, gates that wait days, sleeps and retries work as on SQLite. Claims are leased rows, so two dispatchers never run one row.
- B. The door's `/rt/*` pull over HTTP: what the desk did with wren. Rejected: a pulled call has no journal, so a workflow's gate state and steps are lost on a rerun.
- C. Host-agent pools: rejected. A pool runs one process per call (a command), with no object state.

## Design

1. **Setting `runtime`: `sqlite` (default) or `door`.** `door` reads `~/.config/durable/token.env` (`durableTokenFile`): DURABLE_DOOR_TOKEN for calls, DURABLE_DATABASE_URL for the desk. The door URL is `durableDoorUrl` (default `http://127.0.0.1:4780`). npm users never set it.
2. **Callers.** `ingress()` in door mode sends every call to the door: runs, the Runs registry, `browser`, `sites`, jobs. The SQLite file is never opened.
3. **The desk.** In door mode: one `Registry` of `app.services` plus `Upkeep`, `register`, each service put in namespace `autobrowse`, and a `Dispatcher` with lane `{only: those names, pauses: {except: []}}` that runs `runTurn` on its own `postgres` pool (max 4). Concurrency 4.
4. **The door grant.** `local` adds namespace `autobrowse` (durable `src/pg/local-door.ts`).
5. **Timers become schedules.** Service `Upkeep`, handlers `disk`, `probe` and `upstream`. Schedules `autobrowse-disk` (every 15 min), `autobrowse-probe` and `autobrowse-upstream` (every 6 h), put by the desk at start. The door's schedule pass inserts the rows. In sqlite mode the timers stay. The memory-pressure log and the event-loop watch stay in the desk: they sample, they run no work.
6. **Pause.** The `durable` bin gets the `jobs` commands (`pause`, `resume`, `schedules`, `services`). `durable jobs pause autobrowse "why"` holds every autobrowse row at claim; a schedule tick is skipped while paused.
7. **Removed.** `src/app/door-pull.ts`, the `desk` site service (`desk/*`, only wren called it), the `claude` ask service (only wren called it), `DESK_DOOR_URL` and `DESK_DOOR_TOKEN`.
8. **Cutover.** Nothing is in flight but one test job. Set `runtime: door` in `~/.config/autobrowse/settings.json`, reload the desk, keep `runner.sqlite` as `runner.sqlite.before-door-2026-12-21`.

## Chrome budget

The host agent caps Chrome at 8 for its own children only. Its admission also reads free memory and load, so a busy desk makes it admit fewer careers runs. One shared Chrome count is not built here: it needs the desk to report into the host agent's feed. Trade-off taken: autobrowse runs ~1 browser run a day.

## Failures by hand

- The desk dies mid-run: the lease ends, another claim reruns the turn; journaled steps replay, the step in hand runs again (at least once).
- A call runs twice: same idempotency key at the door answers the first id; a keyed site write is kept once by the send journal.
- Postgres down for an hour: the door, careers and autobrowse runs wait; CLI explore and `site call` run on.
- Postgres answers in 30 s: the dispatcher's claims wait; the lease (60 s) holds; CLI calls wait on the door.
- A person pauses during a run: the row in hand finishes its turn; new rows stay pending.
- Two writers on one object key: the store's key lock runs one turn at a time.
- The clock jumps: leases and `run_at` use Postgres `now()`, one clock.

## Stall test

Run 12-21, 12:31 to 12:36, live data (script `scratchpad/stall.sh`).

Steady state before: `hn-search door-proof-1` returned rows; careers runs landed about once a minute (89 in the hour).

| Stalled | For | What waited | What ran on |
|---|---|---|---|
| The desk, during an `hn-search` run | 120 s | the run | `autobrowse status` answered in 1 s; careers schedules made runs at 12:32 and 12:33 |
| The door | 60 s | `job start` (answered `Accepted` after 61 s); durable's schedule ticks, careers' too (the 12:35:16 tick was made at 12:35:28) | the desk's database link; no desk turn was open in the window |
| Nothing, `durable jobs pause autobrowse` | 20 s | a new `sites/caps` job stayed `pending` | it ran `done` 15 s after resume |

After each stall the work finished once: all 5 invocations `done`, attempt 1, 0 failures. No run ran twice.

Found:
- A stalled door (alive, not answering) held a CLI call with no limit. A dead door fails at once (connection refused). Fixed 12-21: `job start` tries for 10 s each time, again with the same key for up to 2 min (the door takes it when it wakes, one job), then fails and names the key; `job peek` stops at 10 s (`DOOR_TRY_MS`, `DOOR_SEND_MS` in `src/app/client.ts`). A long call (`run`, `status`) still waits by design and says so after 10 s (`patient`).
- careers-scan runs show `paused` (exit 1) from 12:24, before the test. That is careers' own failure rule, not this change.
