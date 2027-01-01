# autobrowse timeline

<!-- timeline: made by record.mjs --write; do not edit -->

Each choice as problem → card, oldest first, by area. Indented: a later card that replaces or extends the one above. The why and the options are in each card; the front page is [ARCHITECTURE.md](ARCHITECTURE.md).

## Browser

- **2026-09-22** Bot detection: dead-center clicks, teleporting pointer, uniform 50 ms keystrokes. The owner wanted human typing and mouse paths in one place.
  → [Humanized input facade (Hands) for every click and keystroke](decisions/2026-09-22-human-hands-facade.md)
- **2026-09-25** Sign-ups and reads stop on reCAPTCHA, hCaptcha, Turnstile and image puzzles. The owner allowed solving them (09-25).
  → [Captcha solving by a vision model, through the input facade](decisions/2026-09-25-captcha-model-eyes.md)
- **2026-09-27** Sites branch on state (remembered account, new device, A/B test), and linear scripts break on each branch. Cloudflare's sign-in changed under a flow because the browser remembered the account.
  → [Screen state machine: recognizer and handler per known page](decisions/2026-09-27-screens-determinism.md)
- **2026-09-29** X, LinkedIn and Cloudflare fingerprint the machine. Bundled headless Chromium exposed software WebGL, no plugins and a headless UA.
  → [Real Google Chrome via Patchright; no stealth patches](decisions/2026-09-29-real-chrome-no-stealth-shims.md)
- **2026-10-04** Google caps searches and LinkedIn blocks by IP. The home IP must stay clean; datacenter IPs are blocked at once.
  → [Egress routing: named proxy exit per profile, home line by default](decisions/2026-10-04-named-exits-per-profile.md)
- **2026-10-06** A Chrome profile opens in one browser only. Orphaned browsers, idle explore sessions and held sessions piled up with no list and no stop.
  → [Profile mutex via Chrome's SingletonLock; session registry from port files](decisions/2026-10-06-profile-lock-and-held-sessions.md)
- **2026-10-27** The accessibility tree misses controls a locator reaches: a clickable div with no role, a closed shadow root. The agent can't act on what it can't see.
  → [Page perception: accessibility tree plus missed controls, set-of-marks last](decisions/2026-10-27-page-read-tree-plus-extras.md)
- **2026-11-04** A provider wall on another product (Google on YouTube) found no sign-in, because the runner signed in as the session's site. The fix then signed in to the first account found, possibly the wrong one.
  → [plan.account selects the profile; agent sessions never auto sign in](decisions/2026-11-04-account-names-the-profile.md)
- **2026-11-05** Nothing recorded whether a route's browser leg is permanent or a stand-in until an API exists. The call ledger shows which leg ran, not why.
  → [Route standing as code (final | waits), enforced by a test](decisions/2026-11-05-route-states-its-standing.md)
- **2026-11-09** 16 GB Mac; one explore Chrome hit 18 GB (11-09). Playwright keeps every Request up to 10,000, so the driver heap grew too.
  → [Per-browser memory cap with kill; bounded Playwright request buffer](decisions/2026-11-09-browser-memory-cap.md)
- **2026-11-09** A browser read can get data via the site's JSON with the session, the JSON the page fetches on load, or the page itself. A fixed path breaks on site changes; each extra page open adds account traffic.
  → [Fallback chain in one flow: cookie API, intercept, UI](decisions/2026-11-09-browser-rungs-inside-one-flow.md)
- **2026-11-09** OpenCLI has ~1,000 maintained site reads; this repo had a few. Its runtime lacks sign-in, caps, pacing, gates and per-account profiles.
  → [Hand-ported OpenCLI reads, pinned by sha, weekly upstream diff](decisions/2026-11-09-port-reads-by-hand-with-upstream-watch.md)
- **2026-11-10** Some sign-in steps need a person (phone tap, code they hold). Headless can't show the page.
  → [Human-in-the-loop sign-in step: rerun headed with notify](decisions/2026-11-10-person-step-reruns-headed.md)
- **2026-11-26** Every session was Google Chrome. Owner asked for Edge, Brave, Opera GX, Firefox, WebKit, iPhone Safari (11-25).
  → [Multi-engine via Playwright with a per-family capability table](decisions/2026-11-26-playwright-browser-engines.md)
- **2026-11-30** `locate()` silently took the first match of a vague hint. Acts could hit the wrong control, and the miss metric never fired.
  → [Strict locator: ambiguous hint fails with candidates](decisions/2026-11-30-ambiguous-hint-acts-on-nothing.md)
- **2026-12-02** `GET /fetch` jumped from `impersonate` to a 0.8–2.7 GB stealth browser, though many walls are only a JavaScript check or let link-preview bots through. Running a wall's scripts runs untrusted code.
  → [Fetch ladder: Deno-compiled sandbox runs wall scripts, link-preview UA rung](decisions/2026-12-02-fetch-ladder-offline-solver.md)
- **2026-12-02** Passkeys failed on every site (WA-1525): any patchright init script, binding or trace makes it serve documents by `Fetch.fulfillRequest`, which drops TLS state, so Chrome refuses WebAuthn. Also, detaching any page-level CDP session turns off the page's virtual authenticator, and eight helpers (the live view's `paintScale` among them) did.
  → [Raw CDP document scripts on Chrome: passkeys work; no trace there](decisions/2026-12-02-no-patchright-document-hooks.md)
- **2026-12-02** Page code sat inline in Node files: ~120 calls in 52 files. No DOM lib, so 15 files held hand-written DOM shims and casts. A closure or Node import compiled, then threw `ReferenceError` in the page. tsx `keepNames` added `__name(...)` the page lacks. DOM helpers were copied per file; a fix (82e5c4e, focus in a shadow root) reached one copy.
  → [Page code as its own DOM-typed project, one snippet per call](decisions/2026-12-02-page-code-own-project.md)
- **2026-12-20** A fixed site map (`EGRESS_SITES`) cannot react: SmartRecruiters' DataDome blocked the home IP and 9 runs died before env changed. Residential bytes cost $1-8/GB.
  → [Proxy escalation: a site that blocks the home line moves to a proxy exit](decisions/2026-12-20-escalate-blocked-sites.md)

## Hub

- **2026-12-06** The hub draws every feed with one row view. The feed shape lived only in hub.html and in each writer. The failed and reviewer feeds sent bare rows (no columns, icon or state). The hub fell back to numbered "In line" rows, and nothing said why.
  → [Hub queue feeds: one Zod schema in autobrowse, a copy in careers, a drift test](decisions/2026-12-06-queue-feed-schema.md)

## Live view

- **2026-10-27** A person watching a headed run must see what the agent sees: numbered refs, the act's target, the agent's goal and trace.
  → [Agent overlay as an in-page DOM layer](decisions/2026-10-27-overlay-in-page.md) (replaced)
  - **2026-11-04** replaces: The in-page layer was a DOM node the page could see, and needed inert/aim rules so agent presses landed under it. Page can't tell a person's click from the agent's.
    → [Agent overlay as a native OS window from one Rust/wry host](decisions/2026-11-04-overlay-native-window.md)
- **2026-11-04** The Rust overlay host must reach every install on every OS with no local build.
  → [Prebuilt native binaries for every platform in one npm package](decisions/2026-11-04-native-binaries-in-package.md)
- **2026-11-25** Headed Chrome takes the front at launch and when a site opens a tab or popup.
  → [Headed Chrome with a focus-steal guard](decisions/2026-11-25-headed-window-focus-guard.md) (replaced)
  - **2026-11-25** replaces: The person must watch and take over a run, and Chrome must never take focus. Headed steals focus (guard proof failed); headless has no window.
    → [Live view: headless Chrome via CDP screencast into a native viewer](decisions/2026-11-25-live-view-headless-stream.md)
- **2026-11-28** One viewer app per session: no overview, one Dock icon and toast per session, no single "needs you" list.
  → [Single hub process per Mac over a Unix socket, tear-off windows](decisions/2026-11-28-live-view-hub.md)
- **2026-12-02** 12-02: careers queue sent nothing for 40+ min, no screen said why. Hub showed running sessions only; a paused host starts no runs, so the hub quit after 30 s.
  → [File-based status feeds polled by the hub; hub stays up while paused](decisions/2026-12-02-hub-shows-local-feeds.md)
- **2026-12-04** The owner (WA-1552, 12-04): the terminal transport must be "as performant as possible". Each watched session forked `tmux capture-pane` every second for its 2-line strip. The panel used the xterm DOM renderer with no measured basis.
  → [Hub terminal: tmux attach in a pty per panel, xterm DOM renderer, strip over one tmux control client](decisions/2026-12-04-terminal-bridge.md)
- **2026-12-08** William saw hangs between queues (12-08). The app draws the hub in WKWebView (WebKit). There, an inherited-style change on the explorer (inert, visibility) restyles every row node: 790 rows are ~16k nodes, so shut, Esc on a row and a queue switch took 180–220 ms frames. Rows built in steps (da17fa8) measured 18–34 ms, but in Chromium; in WebKit all rows still end up in the page.
  → [The hub's explorer puts only the rows near the screen in the page (TanStack Virtual, rows in flow)](decisions/2026-12-08-hub-explorer-virtual-list.md)
- **2026-12-08** The viewer and the hub hold each overlay and phase in loose flags (viewer: 11 that pick the cover, the needs bar and the overlay; hub: 8 for the flyout, popovers, sheet, drags and explorer). Nothing stops two overlays at once, an ask left with no answer, or a flag set after the session ended. William picked scope B on 12-08 (WA-1630): a part with more than on and off runs on a machine.
  → [Live pages run their multi-state parts on XState machines, bundled and inlined](decisions/2026-12-08-live-page-state-machines.md)

## Observability

- **2026-09-22** The owner asked whether the agent loop is durable and traced, and whether credential use should be signed. An edited ledger row went unseen.
  → [Tamper-evident ledgers: hash-chained JSONL; runs retained forever](decisions/2026-09-22-hash-chained-ledgers.md)
- **2026-10-09** Success rate and every failed try were unknown. History was the point, but the caps ledger dropped calls after 14 days.
  → [Success metrics computed from each source's own ledger](decisions/2026-10-09-success-from-each-ledger.md)
- **2026-10-24** Traces filled the Mac's disk (~8.5 GB/day from failed runs alone), and a trace is the main record of why a run failed.
  → [Trace archive: S3 Glacier IR, then Deep Archive; local disk swept](decisions/2026-10-24-traces-to-glacier.md)

## Run and change

- **2026-09-21** The owner wanted autobrowse usable as a library at any layer (09-21). Code that reads `process.env` can't run with a caller's own keys and stores.
  → [Dependency injection: pure modules, env read only in composers](decisions/2026-09-21-pure-pieces-env-in-composer.md)
- **2026-10-03** The API returned errors in several shapes, so callers parsed text.
  → [HTTP errors as { error, code }; lists as bare arrays](decisions/2026-10-03-http-api-conventions.md)
- **2026-10-16** A revoked token kept failing calls until its expiry date, because renewal was date-based only.
  → [Revoked token: immediate refresh, tracked in a file outside the runtime](decisions/2026-10-16-refused-token-due-now.md)
- **2026-10-26** The env file mixed secrets and plain settings, so a settings change touched a file of secrets.
  → [Config in settings.json (zod-validated); env file for secrets only](decisions/2026-10-26-settings-file-env-for-secrets.md)
- **2026-10-28** A login wall or captcha on a read wasn't terminal: the runtime retried for hours and the caller gave up with "the worker did not answer".
  → [Typed terminal error codes on refused reads](decisions/2026-10-28-access-codes-on-refusals.md)
- **2026-11-09** Forty error classes, no common shape; agents parsed error text. The wren seam's access codes couldn't change.
  → [Error mapper: one contract {code, hint, retryable}, sysexits exit codes](decisions/2026-11-09-one-error-contract-mapper.md)
- **2026-11-12** Identical GETs repeated (one dead Meta post read 185 times in a month), spending caps and tokens. A failing API kept taking calls.
  → [Read cache (TTL/LRU), request coalescing, circuit breakers on API legs](decisions/2026-11-12-kept-reads-and-breakers.md)
- **2026-12-03** Three kinds of stored data change shape over time: the runner's SQLite file, sealed records (files, papers), and JSON files with a `v` tag (autotrack). None has a migration runner.
  → [Stored formats: additive changes, zod tolerant reads, one-off verified moves](decisions/2026-12-03-stored-formats-additive.md)

## Runtime and jobs

- **2026-09-19** Steps sign in, pay or post. A crash mid-run must not repeat a finished act, and an approval wait can last days.
  → [Restate: durable execution for workflows](decisions/2026-09-19-restate-durable-runtime.md) (replaced)
  - **2026-10-20** extends: A durable call that failed mid-flow restarted at step 1 on retry, repeating screens already passed.
    → [Resume from the last screen, keyed by call key](decisions/2026-10-20-resume-by-screen-and-call-key.md)
  - **2026-11-09** extends: wren calls the desk for every signed-in site act. Under Restate Cloud the desk exposed a tunnel and Restate pushed. wren left Restate on 11-09.
    → [Pull-based worker: desk polls wren's door (/rt/*)](decisions/2026-11-09-desk-pulls-from-wren-door.md) (replaced)
    - **2026-12-21** replaces: wren's door went down with its box (12-20). The worker took its calls from that door, so it could not start, and `autobrowse job start` stayed pending. autobrowse's runs sat in their own SQLite file, apart from careers' runs in durable's Postgres: no pause, no dead letters, no schedules.
      → [Runs on durable's door on this Mac (namespace autobrowse); npm users keep SQLite](decisions/2026-12-21-runs-on-durable-door.md)
  - **2026-11-16** replaces: After wren left Restate (11-09) the engine (run objects, Runs registry, `browser`, `do`, `sites`) had no server. `autobrowse run` couldn't run.
    → [Embedded durable runtime: wren's turn code on node:sqlite, in-process](decisions/2026-11-16-local-sqlite-runner.md)
    - **2026-12-09** extends: The turn core lived in wren and autobrowse held a hand copy, 50 lines behind. The queue named wren in its code and docs, so the dependency pointed the wrong way.
      → [Shared package: the durable queue core in @william_jin/durable, never copied](decisions/2026-12-09-durable-queue-package.md)
- **2026-09-19** Sites need an always-on host; some accept only the home IP and real Chrome profiles.
  → [Split deploy: sites worker on AWS, desk worker on the Mac](decisions/2026-09-19-worker-on-aws-box.md) (replaced)
  - **2026-10-02** replaces: The AWS box cost money monthly, and X, LinkedIn and Cloudflare flagged its datacenter IP and software WebGL. The Mac's Chrome showed no tells.
    → [Single worker on the operator's Mac, residential IP](decisions/2026-10-02-one-worker-on-the-mac.md)
- **2026-09-20** The `domain` workflow ran 14 steps here; 10 were plain API calls (DNS, directory, mail). API, email, DB and enrichment flows sat in a browser repo.
  → [Service boundary: browser legs here, API and data flows in wren](decisions/2026-09-20-browser-legs-only-wren-owns-api-flows.md) (replaced)
  - **2026-09-21** replaces: The caller (wren) needs one client per site and must never choose between API and browser. APIs are gated, partial or absent, and even API keys need a browser to create.
    → [Facade per site in its official REST shape: API first, Playwright fallback](decisions/2026-09-21-site-facade-api-first-browser-fallback.md)
- **2026-09-21** The owner wanted Claude Code (subscription, no API key) as a first-class model provider (09-21).
  → [LLM gateway: one Llm seam; Claude Code CLI is one provider](decisions/2026-09-21-one-llm-seam.md)
- **2026-09-30** Several businesses share one autobrowse with isolated data, but every account, profile, ledger and SSM path assumed one owner.
  → [Multi-tenancy: one process per tenant, namespaced resources](decisions/2026-09-30-one-process-per-owner.md)
- **2026-10-03** The worker runs from the shared checkout that sessions commit to. Commits must reach prod unattended; half-made edits must never ship.
  → [Continuous deploy by a 1-min launchd poll of HEAD](decisions/2026-10-03-desk-deploy-by-poll.md) (replaced)
  - **2026-12-21** replaces: The worker's queue moved into durable on 12-21, but the worker kept two launchd jobs of its own: one to run it, one to update it. William, 12-21: "consolidate the desk into durable".
    → [Supervised worker: the worker is a child of durable's host and updates itself](decisions/2026-12-21-worker-under-durables-host.md)
- **2026-10-15** A profile opens in one browser at a time. A desk call that hit a profile held by an explore session failed, and the scheduler read it as a failed post.
  → [Busy profile: the call waits on a durable sleep, never fails](decisions/2026-10-15-busy-profile-queues-call.md)
- **2026-11-10** One browser per profile, so independent reads on one account serialized.
  → [Reader-writer lock per profile: parallel read tabs, exclusive writes](decisions/2026-11-10-reads-share-a-profile-writes-alone.md)
- **2026-12-01** Some browser work needs agent judgment for a whole task, queued like any job, watchable and take-over-able.
  → [Agent task: queued job running Claude Code in tmux](decisions/2026-12-01-agent-task-command-job.md)

## Sign-in

- **2026-12-04** The owner (WA-1572, 12-04): agents miss emailed 2FA codes and logins fail. Codes were read only from an address's own Gmail token or the Workspace. `w3jin@uwaterloo.ca` forwards to a Gmail, but nothing mapped one to the other. A bare `code` needed `--codes` at session start. One shared inbox serves many parallel applications.
  → [Emailed codes: each address read by its route (own token, Workspace, or MAIL_FORWARDS filtered by To)](decisions/2026-12-04-email-code-routes.md) (replaced)
  - **2026-12-05** replaces: The owner (WA-1588, 12-05): one call should give the code or link for an address, with the forward, the token and the mailbox under it. The route was strings (`web:<login>`, `MAIL_FORWARDS`, a token found by env name). The forward answered only when the mailbox read threw, never when it found nothing. careers read Gmail by its own token and never saw the UW mailbox.
    → [Emailed codes and links: one mail module, a source list per account, sources raced](decisions/2026-12-05-mail-sources.md)

## Trust

- **2026-09-21** autobrowse reached a buy-credits form on its own (09-21). Owner: payment details need an approval gate.
  → [Payment gate: human approval before any spend, detected by element](decisions/2026-09-21-payment-gate.md)
- **2026-09-22** autobrowse was both browser and secret store, with different change reasons and consumers: wren's worker needs the secrets, never the browser.
  → [Secrets in credvault (own package); autobrowse keeps their use](decisions/2026-09-22-vault-in-credvault.md)
  - **2026-12-06** extends: A password was typed only on a host that carries its site's name. Workday tenants and signups that hand off to another host carry other names, so good sign-ins were refused.
    → [A login's fields go on any host; every fill audited, a canary refused](decisions/2026-12-06-login-fields-on-any-host.md)
- **2026-09-27** Each agent should reach only its tools. The owner asked whose job that is.
  → [Scoped agent API keys, enforced server-side (IAM-style)](decisions/2026-09-27-agent-keys.md)
- **2026-10-02** A site can have several accounts (main, alt, admin). Callers pick one without knowing usernames, and stored data must not move.
  → [Account roles as aliases over stable keys; no rekey](decisions/2026-10-02-account-roles.md)
- **2026-10-16** wren parsed error text to guess whether a post went out. A guess either double-sends or drops a send.
  → [Idempotent writes: sent / not_sent / unknown, via send journal and read-after-write](decisions/2026-10-16-send-verdicts.md)
- **2026-10-19** Vendor API keys lived in env files, apart from credentials. Two sources drift, and a key value surfaced in a local env read.
  → [API keys as vault credentials; env vars are a generated projection](decisions/2026-10-19-api-keys-as-accounts.md)
- **2026-10-20** ID papers had a sealed, gated store; other form documents (transcript, resume) had none, though they are personal data too.
  → [Single encrypted document store, per-kind access gate](decisions/2026-10-20-one-sealed-file-store.md)
- **2026-10-24** Playwright traces keep typed passwords, codes and session cookies, and traces are backed up to a bucket.
  → [Playwright traces: secrets masked at save, everything else kept](decisions/2026-10-24-trace-secrets-scrubbed-at-save.md)
- **2026-10-29** Sites restrict accounts that act or read too much per day. Refused acts also spend the site's patience, and one account's reads must never spend another's quota.
  → [Rate limits per account and bucket; limits.json overrides code defaults](decisions/2026-10-29-caps-per-bucket.md)
- **2026-11-25** A profile's sign-in lived only in its folder on this Mac: no backup, no other machine could use it.
  → [Session snapshots: sealed, versioned Playwright storageState in S3](decisions/2026-11-25-authbridge-sealed-snapshots.md)

## Workflows

- **2026-09-20** Sites sign in through a provider button ("Continue with Google"). Each was ad hoc: a per-site `oauthLogin` for two sites, API consent by hand.
  → [Provider registry: one OAuth \"Continue with X\" sign-in for every site](decisions/2026-09-20-sign-in-through-provider-registry.md)
- **2026-09-21** Some chores need OS-level acts: system settings, native apps, root commands.
  → [Desktop automation as a session leg via System Events](decisions/2026-09-21-desktop-leg-over-system-events.md) (replaced)
  - **2026-11-16** replaces: An agent must drive any Mac app the way explore drives a page: same journal, steering, overlay, compile.
    → [agent-desktop as the desktop engine behind a shared Scene port](decisions/2026-11-16-desktop-sessions-on-agent-desktop.md)
- **2026-09-21** Compiled workflows break when a page changes. Rebuild-by-rerun advances one step per run.
  → [Self-healing: an agent patches only the failing step, then re-proves](decisions/2026-09-21-heal-at-the-break.md)
- **2026-09-21** The owner wanted one entry point for any chore from CLI, code or agent. Each route, workflow and flow had its own.
  → [do verb: one router from goal to route, workflow or tool](decisions/2026-09-21-one-verb-do.md)
- **2026-09-22** A model's run must replay with no model. Each compile needed the same manual last mile: inputs, fill and submit split by a gate, a proof read after the irreversible act, a test.
  → [Compiler: recording to editable outline to typed TS module, proven by test](decisions/2026-09-22-compile-to-typed-module.md)
  - **2026-09-30** extends: The owner wanted fixed workflows derived from successful runs (e.g. manual sign-ins in explore), with no per-site code.
    → [Walks: declarative JSON workflows run by one interpreter](decisions/2026-09-30-walks-are-data.md)
    - **2026-10-29** extends: Hand-written flows, compiled workflows and agent acts were three systems. An agent couldn't find a site's existing workflows, and a list job cost one agent turn per page.
      → [Unified workflow system; agent-written loops with keyed at-most-once acts](decisions/2026-10-29-one-workflow-system.md)
    - **2026-11-12** extends: Read walks click through pages every run though the page fetched the same JSON. Clicks are slow and break on layout changes.
      → [Learned XHR replay tier for read walks, UI fallback](decisions/2026-11-12-walk-request-tier.md)
- **2026-10-04** Walks, screens, fixes and sign-ins one owner taught should reach others without leaking data or widening where a password can be typed.
  → [Plugin distribution on npm: data mods by default, code mods need --trust](decisions/2026-10-04-mods-on-npm.md)
- **2026-10-05** Row extraction (search results, an ad library) must run with no model on later runs, and handle pages a selector list can't: rows split across siblings, dates in attributes.
  → [LLM-generated list extractors, run in a network-isolated sandbox](decisions/2026-10-05-ai-written-extractors-in-sandbox.md)
- **2026-10-05** Every site signs in differently, and sign-in pages branch more than any other.
  → [Per-site sign-in code or form spec](decisions/2026-10-05-sign-in-code-per-site.md) (replaced)
  - **2026-11-26** replaces: Sign-ins were code per site or a form spec. A new screen meant a code change, and the walker could type a secret on an unmatched page.
    → [Sign-ins as typed branching walk data; heal adds a branch](decisions/2026-11-26-sign-ins-as-branching-walks.md)
- **2026-10-20** One model call per act is slow and costly. A model planning many acts can run past a page it never saw.
  → [Agent action batching, bounded by code (maxBatch 6)](decisions/2026-10-20-code-ends-agent-batches.md)
- **2026-10-24** Compiled workflows carried the operator's handles, emails and names as code defaults, so they shipped in the npm package.
  → [Operator config in a plan file, never in compiled code](decisions/2026-10-24-plan-file-holds-operator-values.md)
- **2026-10-24** Every install learns flows and fixes alone. A shared library needs traces and flows from many machines without their personal data.
  → [Shared flow library with on-device PII scrubbing, opt-out](decisions/2026-10-24-shared-library-on-by-default.md) (replaced)
  - **2026-12-21** replaces: The shared library sent scrubbed traces and proven flows to Wren's ingest (share.wrenautomation.com). Wren retired on 2026-12-20: the ingest, Presidio pass and gate had no home.
    → [No shared library: traces stay on the machine; the registry is filled by hand](decisions/2026-12-21-no-shared-library.md)
- **2026-11-02** Inputs were untyped strings, and a file input was a local path: dead on a server and for other users.
  → [Typed workflow inputs (zod); files as content-addressed S3 refs](decisions/2026-11-02-file-inputs-as-s3-refs.md)
- **2026-12-05** The apply flows for Greenhouse, Ashby and Lever lived in the private careers repo, tied to its database, mail and one person's answers. A public post (12-05) tells readers to install autobrowse and apply with their own agent.
  → [Job apply ships inside autobrowse as JavaScript; the person's data rides in a profile](decisions/2026-12-05-job-apply-pack.md)
- **2026-12-31** The tools that bought sending domains and set up cold-email inboxes served Wren, which closed on 2026-12-20; nobody ran them in 45 days.
  → [Cold-email tools removed: sending domains and inbox setup live in git history](decisions/2026-12-31-cold-email-tools-removed.md)

<!-- /timeline -->
