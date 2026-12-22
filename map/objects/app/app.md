---
type: object
cluster: app
universe: live
status: verified
verified: 2026-09-28 @ 70aefc3
entity: src/app/services.ts
---

# App

The composition root: every service, store and seam built once from settings, lazily: `App` from `buildApp` in `src/app/services.ts`; the worker process is `src/app/main.ts`.

## Why this shape

Deps are made in one file so the CLI, the worker and tests share the same wiring; a CLI command imports only what it needs so start stays fast (`src/app/cli-*.ts`, lazy imports).

## Shape

- `App { services, channel, workflows(), proofs(), catalog, browser, bus, memory, sink, sites, idle, display, credentials, onFailure, doer }` — `src/app/services.ts:196-229`; `buildApp(settings, log)` — `:231`
- Factories: `browserOptions` `:251`, `llmFor` `:334`, `credentialsFor` `:424`, `codesFor` `:618`, `loginFor` `:665`, `envStoreFor` `:920`, `approverFor` `:1017`, `channelsFor` `:1086`, wallet and profiles `:761-789`
- `src/app/main.ts`: `buildApp` → `startRunner` on `RUNNER_FILE` ([[local-runner]]) → `startUiServer` (`src/ui/server.ts:34`) → `scheduleIdleStop` (`src/app/idle.ts:70`) and `selfStopper` (the box stops its own instance, `src/app/box.ts:67`)
- Services on the runner: run objects (hand-written), `Compiled`, `Runs`, `browser`, `sites`, `do`
- `src/app/desk.ts`: the Mac's lean worker: it runs `app.services` plus `Upkeep` (`src/app/upkeep.ts`). `runtime: door`: durable's `Dispatcher` on db `durable`, namespace `autobrowse`, upkeep by durable schedules; `sqlite`: the runner's file, upkeep on timers. No UI, idle stop or evaluator. durable's host keeps it up (`workers` in durable's `deploy/mac/host.json`); node needs Full Disk Access (the repo is under ~/Documents). With `--self-update` it exits on a new commit that touches `src/`, `package.json` or the lockfile and loads (`src/app/self-update.ts`); the host starts the new code.
- Library surface for other code: `src/index.ts` and the package `exports` (`.`, `./sites`, `./auth`, `./do`, `./agent`, `./flows`, `./llm`); bin `dist/app/cli.js`

## Connected to

- **owns:** every service instance
- **owned-by:** the process
- **joins:** [[settings]], [[backend]] (the UI's port over the app), [[run-object]], [[runs-registry]], [[browser-service]], [[site-facade]], [[ability]], [[channel]], [[credential]], [[flow]] (`App.browser`)

## If you change this

- **Hits:** `src/app/main.ts`, `src/app/backend.ts:338-479` (`localParts`, `backendFor`, `localBackend`), every `src/app/cli-*.ts`, `src/app/status.ts`, `test/` fixtures that build parts.
- **Does not hit:** the engine's types; flows.

## Surfaces

| Surface | Role |
|---|---|
| worker (`tsx src/app/main.ts`, `deploy/worker-entry.sh`) | builds once |
| desk (`pnpm desk`, launchd on the Mac) | builds once, serves `desk` and `claude` |
| CLI (`bin/autobrowse`: Node runs `src/` through `bin/ts-loader.mjs`, no tsx) | builds what a verb needs; heavy packages load at first use (`test/cli-loads.test.ts`) |

## See

- Source: `src/app/services.ts`, `src/app/main.ts`
- Design: `designs/2026-09-19-deploy.md`
