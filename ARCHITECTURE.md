# autobrowse architecture

Browser, account and desktop automation for people and agents.

- **Runtime:** one worker, kept up by durable's host on the operator's Mac. Its runs sit in durable's Postgres store, reached through durable's local door on 127.0.0.1:4780 ([durable runtime](how-it-works/durable-execution.md)). An npm install with no door keeps embedded SQLite (`node:sqlite`).
- **Browser:** real Google Chrome via Patchright (Playwright fork), one persistent profile per account.
- **Workflows:** recorded runs compile to typed TS modules for deterministic replay. An LLM acts only on unseen screens or to self-heal a broken step.
- **Sites:** one facade per site in the site's official API shape: the API when a token is held, Playwright browser fallback otherwise.
- **Live view:** headless Chrome, [CDP screencast](how-it-works/cdp-screencast.md), native Rust/wry hub app. **Secrets:** credvault.

Each card in `decisions/` is one hard-to-change choice (an ADR). This page is the Q&A index; each answer links the current card.

<!-- sets: architecture-record-questions architecture-record-browser architecture-record-workflows architecture-record-realtime-ui -->

## Runtime and jobs

- **AQ-1 Topology** Single worker (Mac, under durable's host) with an in-process engine [one worker](decisions/2026-10-02-one-worker-on-the-mac.md), [SQLite runner](decisions/2026-11-16-local-sqlite-runner.md). One hub app per Mac for live view [hub](decisions/2026-11-28-live-view-hub.md). Agent tasks are Claude Code sessions in tmux [agent task](decisions/2026-12-01-agent-task-command-job.md).
- **AQ-2 Ownership and dependencies** Owns browser, account and desktop automation, plus each site's API client behind the facade [facade](decisions/2026-09-21-site-facade-api-first-browser-fallback.md). Job apply flows (Greenhouse, Ashby, Lever) ship as a pack [job apply](decisions/2026-12-05-job-apply-pack.md). Depends on credvault [vault](decisions/2026-09-22-vault-in-credvault.md), durable's local door as job queue [door](decisions/2026-12-21-runs-on-durable-door.md), one LLM gateway [LLM seam](decisions/2026-09-21-one-llm-seam.md).
- **AQ-4 Durable execution** Own [durable runtime](how-it-works/durable-execution.md) from the shared package `@william_jin/durable` [package](decisions/2026-12-09-durable-queue-package.md) on durable's Postgres store, with pause per job; callers go through its local door, the worker claims on the database [door](decisions/2026-12-21-runs-on-durable-door.md). Embedded SQLite stays as the fallback mode [SQLite runner](decisions/2026-11-16-local-sqlite-runner.md).
- **AQ-5 Queues and claims** Single consumer: the worker holds up to 4 claims [one worker](decisions/2026-10-02-one-worker-on-the-mac.md). A call for a busy profile queues [busy profile](decisions/2026-10-15-busy-profile-queues-call.md). Agent tasks: durable's host-agent pool, size 1 [agent task](decisions/2026-12-01-agent-task-command-job.md).
- **AQ-6 Ordering and mutual exclusion** Chrome's profile lock ([PID lock file](how-it-works/pid-lock-file.md)): one browser per profile [profile lock](decisions/2026-10-06-profile-lock-and-held-sessions.md). Readers-writer: reads share it as tabs, writes run exclusive [read pool](decisions/2026-11-10-reads-share-a-profile-writes-alone.md). Exclusive handlers: one turn per key [SQLite runner](decisions/2026-11-16-local-sqlite-runner.md).
- **AQ-7 Leases and dead-worker recovery** Renewable leases; an expired lease is reclaimed. On SQLite, a single dispatcher per DB file via a [pid lock row](how-it-works/durable-execution.md), released when the pid dies [SQLite runner](decisions/2026-11-16-local-sqlite-runner.md).
- **AQ-8 Dead letters** Dead letters sit in durable's `rt` schema; a failed call follows the door's retry policy [door](decisions/2026-12-21-runs-on-durable-door.md). Agent tasks exit 75 (glitch, no strike) or 1 + fingerprint (a strike) [agent task](decisions/2026-12-01-agent-task-command-job.md).
- **AQ-11 Tenant isolation** Process per tenant, with namespaced resources [owner](decisions/2026-09-30-one-process-per-owner.md). File inputs under the owner's key prefix [file refs](decisions/2026-11-02-file-inputs-as-s3-refs.md); scoped agent keys [agent keys](decisions/2026-09-27-agent-keys.md).

## Browser

- **BQ-1 Engine** Real Chrome via Patchright [real Chrome](decisions/2026-09-29-real-chrome-no-stealth-shims.md); `BROWSER_ENGINE` swaps engines by a capability table [engines](decisions/2026-11-26-playwright-browser-engines.md). Page code: one DOM-typed project in an isolated world [page world](decisions/2026-12-02-page-code-own-project.md). Raw CDP [document scripts](how-it-works/document-scripts.md), so passkeys work [document hooks](decisions/2026-12-02-no-patchright-document-hooks.md).
- **BQ-2 Session persistence** Persistent Chrome profile per account, picked by the run's account [account](decisions/2026-11-04-account-names-the-profile.md). OAuth buttons go through one provider registry [provider](decisions/2026-09-20-sign-in-through-provider-registry.md). Each sign-in is also an encrypted, versioned S3 snapshot ([storage-state snapshots](how-it-works/storage-state-snapshots.md)) [snapshots](decisions/2026-11-25-authbridge-sealed-snapshots.md).
- **BQ-3 Fingerprint and egress** This Mac's Chrome UA and client hints, no stealth patches [real Chrome](decisions/2026-09-29-real-chrome-no-stealth-shims.md). Egress: per-profile named proxy exit, or the Mac's residential IP [exits](decisions/2026-10-04-named-exits-per-profile.md); a site that blocks the home line moves to the escalation exit for a while [escalation](decisions/2026-12-20-escalate-blocked-sites.md).
- **BQ-4 Resource limits** Per-browser memory cap, killed past it [memory cap](decisions/2026-11-09-browser-memory-cap.md); one browser per profile [profile lock](decisions/2026-10-06-profile-lock-and-held-sessions.md).
- **BQ-5 Page perception** Accessibility tree plus the controls it misses; [set-of-marks](how-it-works/set-of-marks.md) screenshot as last resort. A canvas takes a point click [page read](decisions/2026-10-27-page-read-tree-plus-extras.md).
- **BQ-6 Element relocation** Screens fingerprinted by URL and landmarks [screens](decisions/2026-09-27-screens-determinism.md); elements by locator hints and `nth`, never coordinates. Ambiguous locators fail closed [ambiguous hint](decisions/2026-11-30-ambiguous-hint-acts-on-nothing.md).
- **BQ-7 Humanized input** All input through one "hands" facade that owns timing [hands](decisions/2026-09-22-human-hands-facade.md).
- **BQ-8 Irreversible-action guards** Human approval for spend [payment gate](decisions/2026-09-21-payment-gate.md); [idempotency keys](how-it-works/idempotency-keys.md) stop duplicate writes [send verdicts](decisions/2026-10-16-send-verdicts.md); rate caps per account and bucket [caps](decisions/2026-10-29-caps-per-bucket.md).
- **BQ-9 Write confirmation** Read-after-write check against the account's recent objects: `sent`, `not_sent` or `unknown` [send verdicts](decisions/2026-10-16-send-verdicts.md).
- **BQ-10 Fallback chain** LLM classifies an unseen screen from a closed set [screens](decisions/2026-09-27-screens-determinism.md), then a [self-heal](how-it-works/heal.md) of the broken step [heal](decisions/2026-09-21-heal-at-the-break.md), then human-in-the-loop in a headed rerun [person step](decisions/2026-11-10-person-step-reruns-headed.md).
- **BQ-11 Captcha and 2FA** Vision model solves captchas [captcha](decisions/2026-09-25-captcha-model-eyes.md); TOTP from the vault [vault](decisions/2026-09-22-vault-in-credvault.md); emailed codes and links raced over each account's mail sources [mail sources](decisions/2026-12-05-mail-sources.md); human-only steps rerun headed [person step](decisions/2026-11-10-person-step-reruns-headed.md).
- **BQ-12 API vs browser** Facade per site in the official REST shape: the API when a token with grants is held, else Playwright [site facade](decisions/2026-09-21-site-facade-api-first-browser-fallback.md). Each route declares whether its browser leg is final [standing](decisions/2026-11-05-route-states-its-standing.md).
- **BQ-13 Human takeover** Through the live view; input replayed via Playwright [live view](decisions/2026-11-25-live-view-headless-stream.md). Human-only sign-in steps rerun headed with a toast [person step](decisions/2026-11-10-person-step-reruns-headed.md).
- **R-5 Read fallback ladder** [Read rungs](how-it-works/read-rungs.md) in one flow: site JSON with session cookies, then intercepted XHR, then DOM. Falls through only on breakage; a 429, block or paywall stops the route [rungs](decisions/2026-11-09-browser-rungs-inside-one-flow.md).
- **R-6 Third-party read adapters** Hand-ported, pinned to upstream file and SHA; a weekly upstream-diff watch files a task. Reads only [ports](decisions/2026-11-09-port-reads-by-hand-with-upstream-watch.md).
- **R-8 Page fetch ladder** [Fetch ladder](how-it-works/fetch-ladder.md): `GET /fetch` climbs on a block only: plain, `impit` Chrome TLS, wall scripts in a Deno sandbox with no files or network, link-preview UA, stealth browser, exit IP [solver](decisions/2026-12-02-fetch-ladder-offline-solver.md).

## Workflows

- **CQ-1 Workflow model** Walks: JSON run by one interpreter [walks](decisions/2026-09-30-walks-are-data.md). Recordings compile to typed TS modules [one system](decisions/2026-10-29-one-workflow-system.md); desktop sessions too [desktop](decisions/2026-11-16-desktop-sessions-on-agent-desktop.md). No cold-email tools ship [removed](decisions/2026-12-31-cold-email-tools-removed.md).
- **CQ-2 Agent run to deterministic code** [`compile`](how-it-works/compile.md): recording, outline, proven TS module [compile](decisions/2026-09-22-compile-to-typed-module.md). `do` compiles an agent run under a missing verb [do](decisions/2026-09-21-one-verb-do.md); read walks promote to the site's own JSON request ([learned request replay](how-it-works/learned-request-replay.md)) [request tier](decisions/2026-11-12-walk-request-tier.md).
- **CQ-3 Branching** State-driven: the detected screen picks the next step ([screen state machine](how-it-works/screen-state-machine.md)) [walks](decisions/2026-09-30-walks-are-data.md). Sign-ins are branching walks; self-heal appends branches [sign-ins](decisions/2026-11-26-sign-ins-as-branching-walks.md).
- **CQ-4 Failure handling** [Self-heal](how-it-works/heal.md): kept fix, repairer, then an agent patches only the failing op; one proof run [heal](decisions/2026-09-21-heal-at-the-break.md). Retry resumes on the screen it stopped at [resume](decisions/2026-10-20-resume-by-screen-and-call-key.md).
- **CQ-5 LLM boundaries** A model names a screen on first sight, from a closed set, and writes extractors, repairs and a compile's last mile; code checks each [screens](decisions/2026-09-27-screens-determinism.md). Code bounds each agent action batch [batches](decisions/2026-10-20-code-ends-agent-batches.md); LLM-written extractors run in a [sandbox with no egress](how-it-works/sandboxed-extractors.md) [extractors](decisions/2026-10-05-ai-written-extractors-in-sandbox.md).
- **CQ-6 Crash recovery** A started-but-unfinished act halts the run until the agent answers `ran` or `redo` ([act journal](how-it-works/act-journal.md)) [one system](decisions/2026-10-29-one-workflow-system.md). Keyed writes persist their verdict in a send journal [send verdicts](decisions/2026-10-16-send-verdicts.md).
- **CQ-7 Typed I/O** zod schemas inferred from the recording; files passed as S3 refs [file refs](decisions/2026-11-02-file-inputs-as-s3-refs.md). Operator values in a plan file [plan file](decisions/2026-10-24-plan-file-holds-operator-values.md).
- **CQ-8 Portability** Mods on npm [mods](decisions/2026-10-04-mods-on-npm.md); flows copy between installs through a private registry; no trace leaves the machine [registry](decisions/2026-12-21-no-shared-library.md). `plan.account` resolves an account by key or role to its profile [roles](decisions/2026-10-02-account-roles.md), [account](decisions/2026-11-04-account-names-the-profile.md).
- **CQ-9 Health** Compile and heal both end in a proof run [compile](decisions/2026-09-22-compile-to-typed-module.md). Success rate per source ledger [success](decisions/2026-10-09-success-from-each-ledger.md).

## Trust

- **AQ-3 Invariants** No spend without approval: a yes now, one given ahead, or auto-yes under a cap (off by default) [payment gate](decisions/2026-09-21-payment-gate.md). Every secret fill is audited; a login's fields go on any host, other secrets only on their site's [login fields](decisions/2026-12-06-login-fields-on-any-host.md), [vault](decisions/2026-09-22-vault-in-credvault.md). LLM never commits an action [screens](decisions/2026-09-27-screens-determinism.md). No keyed write sent twice [send verdicts](decisions/2026-10-16-send-verdicts.md). Pure modules read env only as a default [pieces](decisions/2026-09-21-pure-pieces-env-in-composer.md).
- **AQ-9 Idempotency** Idempotency key (the call key) plus a send journal [send verdicts](decisions/2026-10-16-send-verdicts.md); compiled acts run once [one system](decisions/2026-10-29-one-workflow-system.md).
- **AQ-10 Source of truth** Secrets: credvault [vault](decisions/2026-09-22-vault-in-credvault.md). Files: one encrypted store [file store](decisions/2026-10-20-one-sealed-file-store.md). Sign-ins: S3 snapshots [snapshots](decisions/2026-11-25-authbridge-sealed-snapshots.md). Ledgers on disk [ledgers](decisions/2026-09-22-hash-chained-ledgers.md); traces in S3 [traces](decisions/2026-10-24-traces-to-glacier.md); kept reads are cache only ([read cache](how-it-works/read-cache.md)) [kept reads](decisions/2026-11-12-kept-reads-and-breakers.md).
- **AQ-14 Rate, spend and quota** Caps per account and bucket, `limits.json` overrides; retry budget, backoff holds, jittered pacing ([rate-limit buckets](how-it-works/rate-limit-buckets.md)) [caps](decisions/2026-10-29-caps-per-bucket.md). Spend needs a yes [payment gate](decisions/2026-09-21-payment-gate.md); cache hits are free; in-flight reads coalesce ([request coalescing](how-it-works/request-coalescing.md)) [kept reads](decisions/2026-11-12-kept-reads-and-breakers.md).
- **AQ-15 Secrets** credvault [vault](decisions/2026-09-22-vault-in-credvault.md); API keys stored as vault credentials [API keys](decisions/2026-10-19-api-keys-as-accounts.md). Traces scrubbed at write [scrub](decisions/2026-10-24-trace-secrets-scrubbed-at-save.md); a rejected token is due for refresh at once [refused token](decisions/2026-10-16-refused-token-due-now.md).
- **AQ-16 Human approval** The payment gate finds the pay element and asks over the person's own channel [payment gate](decisions/2026-09-21-payment-gate.md). Human-only sign-in steps rerun headed [person step](decisions/2026-11-10-person-step-reruns-headed.md).

## Live view

- **R-1 Watch without focus steal** Headless Chrome, frames streamed to a native viewer [live view](decisions/2026-11-25-live-view-headless-stream.md).
- **R-2 Hub** One hub app per Mac on a local socket; streams only while watched [hub](decisions/2026-11-28-live-view-hub.md).
- **R-7 Non-session status** Reads local feed files every second, only on a directory change [feeds](decisions/2026-12-02-hub-shows-local-feeds.md). One schema checks a feed at the writer and at the hub [feed schema](decisions/2026-12-06-queue-feed-schema.md).
- **R-3 Overlay** Default (live view): an iframe over the stream ([hub protocol](how-it-works/live-hub-protocol.md)) [live view](decisions/2026-11-25-live-view-headless-stream.md). Window mode: a native [click-through window](how-it-works/click-through-overlay.md) from one Rust host [native window](decisions/2026-11-04-overlay-native-window.md); binaries ship in the package [binaries](decisions/2026-11-04-native-binaries-in-package.md).
- **RQ-1 Frame source** CDP `Page.startScreencast` (JPEG) on a dedicated CDP session ([CDP screencast](how-it-works/cdp-screencast.md)) [live view](decisions/2026-11-25-live-view-headless-stream.md).
- **RQ-2 Transport** The session serves its viewer on 127.0.0.1 [live view](decisions/2026-11-25-live-view-headless-stream.md); sessions reach the hub over a Unix socket, JSON lines ([hub protocol](how-it-works/live-hub-protocol.md)) [hub](decisions/2026-11-28-live-view-hub.md).
- **RQ-3 Viewer stack** Native Rust host on wry (system webview), non-activating window [native window](decisions/2026-11-04-overlay-native-window.md), [hub](decisions/2026-11-28-live-view-hub.md).
- **RQ-4 Idle cost** Zero: frames only for the tabs a view shows [live view](decisions/2026-11-25-live-view-headless-stream.md). The hub exits 30 s after the last session, unless `host.json` reports a paused host [hub](decisions/2026-11-28-live-view-hub.md), [feeds](decisions/2026-12-02-hub-shows-local-feeds.md).
- **RQ-5 Backpressure** Load shedding, latest frame wins: the server skips a socket over 2 MB behind; the viewer draws only the newest frame ([CDP screencast](how-it-works/cdp-screencast.md), [live view](decisions/2026-11-25-live-view-headless-stream.md)).
- **RQ-6 Input path** Playwright mouse and keyboard [live view](decisions/2026-11-25-live-view-headless-stream.md). Worker runs are view-only.
- **RQ-7 Access control** Viewer on 127.0.0.1 with a per-session token [live view](decisions/2026-11-25-live-view-headless-stream.md); hub socket in a 0700 folder [hub](decisions/2026-11-28-live-view-hub.md).
- **RQ-8 Viewer failure** The run continues: the session owns Chrome; the hub never drives a page [hub](decisions/2026-11-28-live-view-hub.md).
- **RQ-9 Attention** Non-activating window [native window](decisions/2026-11-04-overlay-native-window.md); hub toast [hub](decisions/2026-11-28-live-view-hub.md), [person step](decisions/2026-11-10-person-step-reruns-headed.md).
- **RQ-10 Terminal** `tmux attach` in a pty per open panel, xterm DOM renderer; the strip captures over one read-only tmux control client ([terminal bridge](how-it-works/terminal-bridge.md)) [terminal](decisions/2026-12-04-terminal-bridge.md).
- **RQ-11 Page states** Multi-state parts (lifecycle, overlays) run on XState machines in `src/`, bundled and inlined into the page by its host [page machines](decisions/2026-12-08-live-page-state-machines.md).
- **RQ-12 Big lists** The explorer puts only rows near the screen in the page: TanStack Virtual, rows in flow with spacers; the open and focused rows stay [virtual list](decisions/2026-12-08-hub-explorer-virtual-list.md).

## Run and change

- **AQ-12 Schema evolution** Additive only: runner tables `CREATE IF NOT EXISTS`, records read through zod with optional or defaulted fields, a move is a one-off copy checked byte for byte; ordered `user_version` migrations at the first rename [formats](decisions/2026-12-03-stored-formats-additive.md).
- **AQ-20 Partitioning** By owner: a process each, resources namespaced [owner](decisions/2026-09-30-one-process-per-owner.md). By Chrome profile: one browser per profile lock [profile lock](decisions/2026-10-06-profile-lock-and-held-sessions.md). By key: one exclusive turn each [SQLite runner](decisions/2026-11-16-local-sqlite-runner.md).
- **AQ-13 Integration and failover** Facade: API, else browser [site facade](decisions/2026-09-21-site-facade-api-first-browser-fallback.md); each route names its final leg [standing](decisions/2026-11-05-route-states-its-standing.md). Reads fall to DOM on breakage, not after a block [rungs](decisions/2026-11-09-browser-rungs-inside-one-flow.md). An open [circuit breaker](how-it-works/circuit-breaker.md) diverts GETs to browser [breakers](decisions/2026-11-12-kept-reads-and-breakers.md).
- **AQ-17 Build and deploy** Self-update: the worker looks at HEAD each minute, load-checks a new commit, then exits; durable's host starts it on the new code [deploy](decisions/2026-12-21-worker-under-durables-host.md). The npm package ships every platform's binary [binaries](decisions/2026-11-04-native-binaries-in-package.md).
- **AQ-18 Config precedence** `settings.json` for config, env file for secrets only. Process env > `settings.json` > env file > default [settings](decisions/2026-10-26-settings-file-env-for-secrets.md).
- **R-4 Error contract** One shape, `{ error, code }` [HTTP](decisions/2026-10-03-http-api-conventions.md). One mapper adds hint, `retryable`, `outcome` and exit code per class [error contract](decisions/2026-11-09-one-error-contract-mapper.md). Refusals carry an access code for the next step [access codes](decisions/2026-10-28-access-codes-on-refusals.md).

## Observability

- **AQ-19 Observability** [Hash-chained](how-it-works/hash-chain.md) append-only ledgers; one run file per explore session [ledgers](decisions/2026-09-22-hash-chained-ledgers.md). Success rate per source [success](decisions/2026-10-09-success-from-each-ledger.md); traces archived to S3 Glacier [traces](decisions/2026-10-24-traces-to-glacier.md).

## How it works

The mechanisms the cards name, explained step by step.

<!-- notes: made by record.mjs --write; do not edit -->

- [Act journal: replay of agent code, at-most-once acts, a halt on an unclear act](how-it-works/act-journal.md): The agent's `code` runs again from the top on each retry. Saved reads replay from a journal, and finished acts are skipped. An act that started but never finished halts the run until the agent says `ran` or `redo`.
- [CDP screencast: streams headless Chrome to the live view as JPEG frames](how-it-works/cdp-screencast.md): Headless Chrome pushes JPEG frames over the Chrome DevTools Protocol. The session sends them as binary WebSocket messages to a canvas in the viewer. The person's mouse and keys go back as Playwright input.
- [Circuit breaker: stops calling a failing API, diverts reads to the browser](how-it-works/circuit-breaker.md): After 5 upstream faults in a row on one token and route, the API leg opens: a GET with a browser leg reads through the browser, any other call fails fast with `Retry-After`.
- [Click-through overlay: a native panel glued above Chrome's viewport, out of the page](how-it-works/click-through-overlay.md): Window mode: a Rust process (wry) draws the overlay in its own transparent window, kept above Chrome's viewport at 30 Hz, click-through except over the panel and its code popup. CDP screenshots and input never see it. The default live view uses an iframe instead.
- [Compile: a recording becomes an outline, then a typed TS module a model may only finish](how-it-works/compile.md): `compile` = structure (rules, no model) → polish (model: names, proofs, extra flags) → render (templates, no model). `finish` lets a model close the last mile under tsc + vitest, 3 rounds, or puts the files back.
- [Document scripts: our code at each document start, with a channel back to Node](how-it-works/document-scripts.md): A script runs at the start of every document in a world the page cannot see, and calls a binding to send JSON back to Node, with no `Runtime.enable`.
- [Durable execution: journaled handler turns on one SQLite file or durable's Postgres](how-it-works/durable-execution.md): A handler's steps are kept in a journal. After a crash, a fresh attempt replays the journal and runs only the steps that never finished. `runtime: sqlite`: one process per SQLite file runs turns; a pid row picks it. `runtime: door`: the worker runs them on durable's Postgres store.
- [Fetch ladder: six rungs per URL, climbed only on a block signal](how-it-works/fetch-ladder.md): `web GET /fetch` tries `plain → impersonate → solve → preview → render → exit` and climbs only when the page is a wall. A block is data on the result, never a thrown error.
- [Hash chain: every ledger row carries the hash of the row before it](how-it-works/hash-chain.md): Each JSONL row stores `prev` (the last row's hash) and `hash` (SHA-256 over `prev` and its own fields). An edited, dropped or reordered row shows as a break, and `autobrowse ledger verify` names the first bad row.
- [Heal: kept fix, then repairer, then an agent on the one broken act, then a proof run](how-it-works/heal.md): A broken locator escalates in three rungs: a kept fix (no model), the repairer (model proposes hints, the flow acts), then an agent that does only the broken act. The agent's act replaces that one op; a proof run decides `healed`.
- [Idempotency keys: a send journal says whether a keyed write went out](how-it-works/idempotency-keys.md): A write with a `sendKey` runs its leg at most once. A file per key records the intent before the act. An unclear end is settled by reading the account's own recent posts, never by a second write.
- [Learned request replay: a read walk answers from the site's own JSON call](how-it-works/learned-request-replay.md): A UI run of a read walk records the page's JSON calls. Each output is traced to the call whose answer holds it, and that call becomes a template (a leg). Later runs answer from the legs and click only when a leg breaks.
- [Live hub protocol: sessions to hub to viewer pane to overlay, over a Unix socket and postMessage](how-it-works/live-hub-protocol.md): Each session dials one hub app per Mac over a Unix socket (JSON lines) and owns its own viewer server. The hub shows each viewer as an iframe pane; the overlay is an iframe inside that viewer. The hub never drives a page.
- [PID lock file: Chrome's SingletonLock says which process holds a profile](how-it-works/pid-lock-file.md): Chrome writes a `SingletonLock` symlink into its profile folder that names `<host>-<pid>`. A live browser at that pid holds the profile. A launch into a held profile fails at once with who holds it, and a worker call waits on a durable sleep.
- [Rate-limit buckets: daily quota per account, retry budget, backoff holds, jittered pacing](how-it-works/rate-limit-buckets.md): Each site call takes named buckets from a per-account daily quota, all or none. Failures that reached the site spend a retry budget. An undone act holds the bucket on a backoff ladder. Browser calls are spaced with jitter.
- [Read cache: answers repeat GETs from memory, spends no cap](how-it-works/read-cache.md): The same GET, by the same account with the same input, answers from memory for the route's TTL (60 s default). It spends no cap, pace slot or token.
- [Read rungs: site JSON with the session, then intercepted JSON, then the page](how-it-works/read-rungs.md): A browser read tries `cookie → intercept → ui` inside one flow. It falls a rung only on `RungBroke` (the way broke); a block throws at once.
- [Request coalescing: identical GETs in flight share one upstream call](how-it-works/request-coalescing.md): A GET that matches one already in flight (same site, account, route and input) waits on that call's promise. It makes no second request.
- [Sandboxed codegen: LLM-written row extractors run offline on a copy of the markup](how-it-works/sandboxed-extractors.md): A model writes a JS extractor once, in a write-run-check loop. The code runs only in a fresh headless Chromium on a copy of the page's markup, with no cookies, no network and a 15 s limit. Later runs reuse the kept code and need no model.
- [Screen state machine: the page picks the next state, not a script](how-it-works/screen-state-machine.md): A walk is a set of screens (states), each with a recognizer and ops. The runner looks at the page, picks the first screen that matches, runs its ops, and looks again until a goal screen. A new branch is a new screen, never a new script.
- [Set-of-marks: numbered boxes on a screenshot, resolved to locator hints](how-it-works/set-of-marks.md): When the accessibility tree misses a target, the agent asks for marks: a screenshot with a numbered box on each control in view. It picks a number; the number turns into locator hints plus `nth`, never a coordinate.
- [Storage-state snapshots: sealed sign-in versions in S3 behind a compare-and-swap pointer](how-it-works/storage-state-snapshots.md): After a run that signed in, the profile's cookies, localStorage and IndexedDB are saved as a new sealed version in S3. A `latest.json` pointer names the newest version and the one machine that may save; it changes only by compare-and-swap.
- [Terminal bridge: tmux attach in a pty per panel, the strip over one tmux control client](how-it-works/terminal-bridge.md): An open terminal panel gets its own `tmux attach` in a pty, sent as bytes to xterm in the viewer. The strip of a closed panel comes from `capture-pane` each second, sent over one read-only tmux control client.

<!-- /notes -->

## Timeline

<!-- timeline: made by record.mjs --write; do not edit -->

Every choice as problem → card: [TIMELINE.md](TIMELINE.md).

### Browser

- 2026-09-20 [Service boundary: browser legs here, API and data flows in wren](decisions/2026-09-20-browser-legs-only-wren-owns-api-flows.md) → 2026-09-21 [Facade per site in its official REST shape: API first, Playwright fallback](decisions/2026-09-21-site-facade-api-first-browser-fallback.md) (current)

### Live view

- 2026-10-27 [Agent overlay as an in-page DOM layer](decisions/2026-10-27-overlay-in-page.md) → 2026-11-04 [Agent overlay as a native OS window from one Rust/wry host](decisions/2026-11-04-overlay-native-window.md) (current)
- 2026-11-25 [Headed Chrome with a focus-steal guard](decisions/2026-11-25-headed-window-focus-guard.md) → 2026-11-25 [Live view: headless Chrome via CDP screencast into a native viewer](decisions/2026-11-25-live-view-headless-stream.md) (current)

### Runtime and jobs

- 2026-09-19 [Restate: durable execution for workflows](decisions/2026-09-19-restate-durable-runtime.md) → 2026-11-16 [Embedded durable runtime: wren's turn code on node:sqlite, in-process](decisions/2026-11-16-local-sqlite-runner.md) (current)
- 2026-09-19 [Split deploy: sites worker on AWS, desk worker on the Mac](decisions/2026-09-19-worker-on-aws-box.md) → 2026-10-02 [Single worker on the operator's Mac, residential IP](decisions/2026-10-02-one-worker-on-the-mac.md) (current)
- 2026-10-03 [Continuous deploy by a 1-min launchd poll of HEAD](decisions/2026-10-03-desk-deploy-by-poll.md) → 2026-12-21 [Supervised worker: the worker is a child of durable's host and updates itself](decisions/2026-12-21-worker-under-durables-host.md) (current)
- 2026-11-09 [Pull-based worker: desk polls wren's door (/rt/*)](decisions/2026-11-09-desk-pulls-from-wren-door.md) → 2026-12-21 [Runs on durable's door on this Mac (namespace autobrowse); npm users keep SQLite](decisions/2026-12-21-runs-on-durable-door.md) (current)

### Sign-in

- 2026-12-04 [Emailed codes: each address read by its route (own token, Workspace, or MAIL_FORWARDS filtered by To)](decisions/2026-12-04-email-code-routes.md) → 2026-12-05 [Emailed codes and links: one mail module, a source list per account, sources raced](decisions/2026-12-05-mail-sources.md) (current)

### Workflows

- 2026-09-21 [Desktop automation as a session leg via System Events](decisions/2026-09-21-desktop-leg-over-system-events.md) → 2026-11-16 [agent-desktop as the desktop engine behind a shared Scene port](decisions/2026-11-16-desktop-sessions-on-agent-desktop.md) (current)
- 2026-10-05 [Per-site sign-in code or form spec](decisions/2026-10-05-sign-in-code-per-site.md) → 2026-11-26 [Sign-ins as typed branching walk data; heal adds a branch](decisions/2026-11-26-sign-ins-as-branching-walks.md) (current)
- 2026-10-24 [Shared flow library with on-device PII scrubbing, opt-out](decisions/2026-10-24-shared-library-on-by-default.md) → 2026-12-21 [No shared library: traces stay on the machine; the registry is filled by hand](decisions/2026-12-21-no-shared-library.md) (current)

<!-- /timeline -->
