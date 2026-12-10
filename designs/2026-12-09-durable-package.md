# The queue owns itself; wren uses it (WA-1648)

William 12-09: "the autobrowse queue is not strictly coupled to wren. Wren can use the queue, not the other way around. That includes naming conventions, code locations etc." And: "invert it so the direction makes sense and is extensible for future systems."

## Today

- The turn core (`turn.ts`, `promise.ts`, `registry.ts`, `ids.ts`, about 1.5k lines) lives in wren `packages/runtime/src/pg/`. Autobrowse holds a copy in `src/runtime/core/` whose headers say "edit there, then copy". The copy is 50 lines behind (wren's failure classes, V17).
- The core is storage-free: it imports only `@restatedev/restate-sdk` types and its own files. Each store is an adapter: Postgres in wren, SQLite (`node:sqlite`) in autobrowse.
- Names: queue comments and protocol speak wren (`rt.*`, `RT001`, `wren's Lane`), the job protocol lines are `wren:result`, `wren:fingerprint`, `wren:retry-after`, and the door header is `wren-subject`.
- Jobs wait in wren's Postgres. The desk and the Mac host agent pull them from wren's door (`api.wrenautomation.com`, `/rt/*`). This keeps the queue alive while the Mac sleeps.

## Target

- One package owns the queue: the turn core, the store interface, a conformance suite any store must pass, and the SQLite store.
- Autobrowse and wren both import it. It imports neither and names neither.
- A future system gets a durable queue by installing the package and picking a store.
- The job protocol uses neutral names. Old names keep working during the switch.

## Options (where the core lives)

| | How | For | Against |
|---|---|---|---|
| **A. Own package `@william_jin/durable` (picked)** | New repo `wren_automation/durable`, on npm. Core, store interface, conformance tests, SQLite store. Postgres store stays in wren for now | The arrow points one way; any system can use it; small install (one peer dep) | One more package to version and publish |
| B. Inside autobrowse (`@william_jin/autobrowse/runtime`) | Export a subpath; wren imports autobrowse (it already does in 3 packages) | No new package | Wren's server runtime pulls a browser package and its release cadence; a future system does too |
| C. Flip the copy | Autobrowse becomes the source; wren copies | No package | Still two copies drifting; the drift is the bug today |

Ranked by: one direction with no copies, then what a future system must install, then release friction. A wins the first two and loses only the third. The local-runner doc (2026-11-16) rejected a shared runtime because it "ties the two releases". The package removes that cost: each side pins its version and moves when it chooses.

## Where jobs wait (William picks; not in this change)

| | How | For | Against |
|---|---|---|---|
| 1. Stay in wren's Postgres (today) | Wren hosts the door; the package's names are neutral | Works while the Mac sleeps; nothing moves | The queue's data still sits in wren's prod database |
| 2. The package's own Postgres service | A small door and database owned by the queue, not by wren | Full split | A new server to host and pay for |
| 3. Local SQLite only | The desk's file | No server | Jobs stop while the Mac sleeps; wren's Lambda cannot send |

Recommendation: 1 now, and use the Postgres store from the package so that 2 becomes a deploy and not a rewrite.

## Steps

1. [done 12-09] Make `durable`: core files from wren (the newer copy), `Store`/`TurnStore` types, the SQLite store from autobrowse, and the conformance tests from both sides. No wren or autobrowse names.
2. [done 12-09] Autobrowse: `src/runtime/core/*` is deleted; it imports the package. Queue file comments lose the wren references.
3. [done 12-09] Wren: `packages/runtime/src/pg/{turn,promise,registry,ids}.ts` and `src/promise.ts` are deleted; callers import the package. The pg store's `Claim` and `Submit` extend the package's; its flush is the package's `TurnStore`. It does not implement the whole `RuntimeStore` (no adapter object yet; its `Lane` has more fields).
4. [readers done 12-09] Protocol: readers accept `job:` and `wren:` lines (wren host agent `failureOf`, careers `jobs/agent-task.mjs`) and both headers `job-subject` and `wren-subject` (wren door).
   - Writers (autobrowse `src/app/task.ts`, careers `jobs/lib.mjs`) switch to `job:` and `job-subject` only after the host agent and the door are redeployed with the new readers. Drop the old names after one release on each side.
5. [done 12-09] Gates: each repo's `peers check`, plus the conformance suite on both stores.

Publishing `@william_jin/durable` and deploying wren's runtime wait for William's yes.

State 12-09: 0.1.0 passed the gates but is not published (tarball `durable/william_jin-durable-0.1.0.tgz`, same bytes as both lockfiles). The autobrowse and wren changes stay uncommitted until it is on npm; then pin `"0.1.0"` in both and commit.
