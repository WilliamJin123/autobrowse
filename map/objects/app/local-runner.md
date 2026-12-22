---
type: object
cluster: app
universe: live
status: verified
verified: 2026-11-16 (WA-1415)
entity: src/runtime/index.ts
---

# Local runner

The engine (run objects, `Runs`, `Compiled`, `browser`, `sites`, `do`) runs durably on one SQLite file, with no server. The Mac's worker or a hand-started `autobrowse worker` dispatches; any shell calls through the same file.

## Why this shape

The engine had no server since 11-09 (wren left Restate). The turn code, the store interface and the SQLite store live in the package `@william_jin/durable` (12-09, WA-1648), which wren also imports; a later shared pg runtime swaps the store, not the handlers. Handlers keep `restate.object` and `ctx`; the SDK is a type and serde library. Design: `designs/2026-11-16-local-runner.md`.

## Shape

- `startRunner({file|store, services, takeOverMs, replay, ...})` → `{store, ingress, dispatching, stop}`; `ingressOf(store, door)`, `localIngress(file)`, `sqliteStore(file, {now})` — `@william_jin/durable/sqlite`, re-exported by `src/runtime/index.ts`
- `RuntimeStore`, `runTurn`, `Dispatcher` (renews leases before each claim, polls 250 ms), `doorFetch(store, {unknownHint})`, `RUNNER_URL` — `@william_jin/durable`, re-exported by `src/runtime/index.ts`
- Routing: `runtime: sqlite` sends every name to the file; `runtime: door` sends every name to durable's door, and the worker dispatches it from Postgres; `ingress({door, owner, runner})`, `doorOf(settings)` — `src/app/client.ts`; the worker's pg wiring — `src/app/worker.ts`, `src/runtime/pg.ts`

## State

- `RUNNER_FILE`, default `~/.config/autobrowse/runner.sqlite`; an owner's is `<ownersDir>/<owner>/runner.sqlite`.
- Tables: `invocations`, `journal`, `state`, `awakeables`, `handlers`, `runners` (the pid lock).

## Connected to

- **owned-by:** the worker (`src/app/worker.ts`) or `autobrowse worker` (`src/app/main.ts`): whichever holds the lock dispatches
- **serves:** [[app]]'s `services`
- **looks-like-but-is-not:** durable's Postgres store (`runtime: door`): the same turn code, leased rows, no pid lock

## If you change this

- **Hits:** the package's own tests (conformance, crash points, lease, pid lock, `due`), `test/restate.test.ts`, `test/profile-wait-restate.test.ts`, `test/send-verdicts-restate.test.ts`.
- Runner code changes go in the `durable` repo; bump the pinned version here.

## Live findings (11-16)

- A CLI call on a file no worker has registered answers 404 naming the service.
- A second process only calls; it takes over within `takeOverMs` (5 s) once the holder exits.
