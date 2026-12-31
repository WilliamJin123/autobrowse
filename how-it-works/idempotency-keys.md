---
title: "Idempotency keys: a send journal says whether a keyed write went out"
covers: [src/sites/send-journal.ts, src/sites/verdict.ts, src/sites/service.ts]
verified: 259e14c7
---
## In one line

A write with a `sendKey` runs its leg at most once. A file per key records the intent before the act. An unclear end is settled by reading the account's own recent posts, never by a second write.

## The pattern

An idempotency key names one logical write. The server stores the key's outcome and answers a repeat with it, so a client may retry safely. The hard case is a crash between "request sent" and "answer saved": the outcome is then unknown, and only a read of the far side can settle it. Reference: [Stripe, idempotency keys](https://stripe.com/blog/idempotency).

## How it works here

1. **The record.** `fileSendJournal()` in `src/sites/send-journal.ts`: one JSON file per key under `<artifactsDir>/sends/`, named by the key's sha256, mode 0600. Each write (`writeToDisk()` in `src/browser/attempt.ts`) is a flushed tmp file, a `rename`, then a sync of the folder, so a crash or a power cut leaves the old record or the new one.
2. **Repeat.** `sendLeg()` in `src/sites/service.ts` reads the key first. `gateOf()` decides:
   - final verdict (`sent`, `not_sent`): answer it, write nothing;
   - a call in this process holds the key (`live`): `unknown`, ask again in 30 s;
   - `submitted` true: go to the verify read;
   - started, never submitted, no call holds it: the process died before the act, so `not_sent` (`before_submit`). `lapse()` settles it and takes the key's claim: a process that still lives finds that at its submit step and stops.
3. **Start.** `journal.start()` writes `{submitted: false}` before the leg runs. The file is made with a link that fails when it exists: of two processes, one starts and the other answers `unknown`, ask again in 30 s. `enter()` marks the key live in memory.
4. **Submit.** The leg calls `markSubmitted()` (`src/browser/attempt.ts`) just before the act: the irreversible click in `flow.ts`, the HTTP request of a non-GET in `facade.ts`, a compiled workflow's start. Its hook `journal.submitted()` is synchronous, so the flag is on disk before the act. It throws when the key is settled or its claim (`<sha256>.claim`) is taken, and the act never runs.
5. **Answer.** The leg returned: `sent` (`how: answer`, with the platform's id and url). An irreversible leg that returned without submitting, and found nothing already there: `not_sent`. The leg threw before submit: `not_sent`. A 4xx after submit: `not_sent` (`refused`). Any other failure after submit: verify.
6. **Verify.** `verifyRead()` waits `VERIFY_WAIT_MS` (30 s), then reads the account's own recent objects through the facade with `verify: true` (never cached). `matchSent()` in `src/sites/verdict.ts` decides:
   - **found:** a row of ours, made since the send began less `CLOCK_SLACK_MS` (5 min), with the same words. Words match equal after `wordsOf()` (entities, Markdown escapes, spacing), or on a shared prefix of 40–120 chars for a cut preview. Verdict `sent` (`how: verified`).
   - **absent:** no such row, and the read is `complete`, or it is newest-first and its oldest row is older than the send. Verdict `not_sent` (`verified_absent`).
   - **unclear:** anything else. Verdict `unknown` with `next`.
7. **Ask again.** `next.when` is `time` (the read worked but cannot prove absence: ask in `VERIFY_AGAIN_MS`, 30 min) or `healthy` (the read failed: 10 min, or `VERIFY_HELD_MS`, 60 min, for a held login). The caller schedules the next ask; no timer runs here. `next: null`: no read can tell; a person decides.
8. **Settle.** `journal.settle()`: a final verdict is never replaced. An `unknown` is replaced by any later verdict.

## Edge cases

- **Unreadable record.** Reads as `submitted: true`, verdict `unknown`. A rerun verifies; it never writes. `verdict` has no route to read back, so it answers that `unknown`.
- **Rate of verify reads.** `VERIFY_GAP_MS` per site: LinkedIn at most one read per key an hour. A read too soon answers the stored verdict.
- **Lagging list.** A route's `lags()` (a TikTok video until processed) turns `absent` into `unclear`.
- **Ranked list.** Instagram ranks comments, so only a `complete` read proves absent.
- **Two processes.** `submitted()` and `lapse()` go for one claim file, so one wins. Which calls run is known only inside a process: a `verdict` asked in a second one gives up a key the first has not submitted yet, and nothing goes out.
- **Durable rerun.** A second guard in `facade.ts`: a rerun of the same durable call on an irreversible route (unless it `resumes`) throws 409 "may have gone through" (`deps.started`). In the browser, `flow.ts` marks an irreversible act on disk as begun once its control is there and before the click, and as done after it (`DoneActs`, `src/browser/attempt.ts`). A rerun that finds either mark, or a file it cannot read, stops for a person. A control that was not found leaves no mark, so the rerun tries again.
- **Not sent, nothing asked.** A busy profile or a refused request before submit deletes the record (`forget`), so the wait runs it fresh.
- **Missed day.** A write with `until` that never started answers `not_sent` once past `until`.
- **New key only from a person.** "Send again" mints a new key. The code never reposts on its own.
- **Kept 30 days** (`KEEP_MS`); `start()` sweeps older files.
- **One machine.** The journal is local to the worker Mac. A second worker would not see it.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Idempotent writes: sent / not_sent / unknown, via send journal and read-after-write](../decisions/2026-10-16-send-verdicts.md)
- [Pull-based worker: desk polls wren's door (/rt/*)](../decisions/2026-11-09-desk-pulls-from-wren-door.md)
- [Durable execution: journaled handler turns on one SQLite file or durable's Postgres](durable-execution.md) (note)
<!-- /used-by -->
