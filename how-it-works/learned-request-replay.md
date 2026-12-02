---
title: "Learned request replay: a read walk answers from the site's own JSON call"
covers: [src/walks/calls.ts]
verified: 622b100
---
## In one line

A UI run of a read walk records the page's JSON calls. Each output is traced to the call whose answer holds it, and that call becomes a template (a leg). Later runs answer from the legs and click only when a leg breaks.

## The pattern

Record and replay at the network layer: watch the page's own XHR and fetch traffic, find the request that carries the data, then send that request instead of driving the UI. The page's cookies and origin make it look like the page's own call. Reference: [Playwright, network events](https://playwright.dev/docs/network).

## How it works here

1. **Eligible walks.** `ineligible()` in `src/walks/calls.ts` allows only read walks: a start page, read-only ops, no irreversible click, no typed secret or profile value, no feed scroll, no screen that repeats, at least one `read` or `records` op.
2. **Listen.** `listenCalls()` keeps same-site XHR and fetch answers that are 2xx JSON: at most 200 calls (`MAX_CALLS`) and 8 MB (`MAX_CALL_BYTES`). Each call records how many acts had run when it was sent; 0 means the start page's own load.
3. **Trace.** On goal, `traceLegs()` finds for each output the call whose JSON holds it: the text for a `read` (at a path, with its `match`), the rows for `records` (the list path and each field's path). Ties go to the latest call.
4. **Template.** `shapeCall()` turns each plan value, earlier output and cookie found in the URL, body or headers into `{{key}}`. It records how each was spelled: raw, URL-, form- or JSON-encoded. Browser-set headers are dropped.
5. **Two ways.** A call made at act 0 is an `intercept` leg: the next run opens the start page and takes the page's own answer. A later call is a `cookie` leg: the run sends it from the page with `fetch`, so the browser adds the cookies.
6. **Store.** `<state>/walk-calls/<site@label>/<name>.json`, per profile, beside the walk (`saveCalls`).
7. **Run.** `runLegs()` opens the start page and waits up to 10 s (`INTERCEPT_MS`) for the intercept calls (`sameCall` matches method, path, query keys and plan values). Then it sends each cookie leg, 1.2 s apart (`LEG_GAP_MS`). Identical requests are sent once. `mapLeg()` reads each output at its path.
8. **Break.** A 4xx, non-JSON, a CORS refusal, a call the page no longer makes, or a shape that does not fit throws `RungBroke`. The walk falls back to the UI for that run and learns again.

## Edge cases

- **Not learnable.** A call with a signing header (`sig`, `nonce`, `x-s`, `timestamp`…), a credential that is not a cookie, or an id that an earlier answer gave is refused for a cookie leg. A plan value under 3 chars (`MIN_VALUE`), or one no call carries, refuses the whole walk.
- **Blocks stop, not break.** A 429, a sign-in answer or a block page stops the run (`classify`); it does not fall back to clicks.
- **Same break twice.** If a broken run learns the same legs again, they turn off for 7 days (`OFF_MS`).
- **Volatile query values.** A query value of 9+ digits (a timestamp) is ignored when matching an intercept call.
- **Writes.** Out of scope: only read walks learn legs.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Learned XHR replay tier for read walks, UI fallback](../decisions/2026-11-12-walk-request-tier.md)
<!-- /used-by -->
