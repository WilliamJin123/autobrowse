---
title: "Long-polling worker: the desk claims calls from wren's door"
covers: [src/app/door-pull.ts]
verified: a227c3f
---
## In one line

The desk opens no port. It long-polls `POST /rt/claim` on wren's door, runs each call it gets, renews the call's lease while it runs and posts the result to `/rt/finish`.

## The pattern

A pull worker asks the queue for work instead of taking pushed requests. Long polling holds the request open until work arrives or a wait ends, so an idle worker costs one open request, not a busy loop. A lease on each claimed job lets the queue give it to another worker if this one dies. Reference: [Amazon SQS, short and long polling](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-short-and-long-polling.html).

## How it works here

1. **Register.** `pullFromDoor()` in `src/app/door-pull.ts` posts `/rt/register` with each service and its handlers (and which are private). A refusal or a down door retries in the loop: 5 s, doubling to 60 s. The desk keeps running.
2. **Claim.** `/rt/claim {services, max: free slots, waitMs: 25000}`. wren holds the request up to 25 s and answers the calls it has. The HTTP timeout is 40 s. `concurrency` is 8 (`src/app/desk.ts`): a call may wait on another of its own.
3. **Run.** `runOne()` finds the SDK handler by `service/handler` and calls its wrapper with `plainContext()`: a plain `ctx` with `run`, `sleep`, `request()` and clients. There is no journal: a rerun starts the handler from the top.
4. **Renew.** Every 20 s (`renewMs`) it posts `/rt/renew {id, attempt}`. wren's lease is 60 s. The answer carries `cancel`; the next `ctx.run` or `ctx.sleep` then throws a 409 `TerminalError`.
5. **Steps.** `ctx.run` with retry options retries in place (50 ms × 2ⁿ, at most 10 s) and ends with a `TerminalError` at its cap. With no options, an error fails the whole call, and wren retries it on the handler's policy.
6. **Calls out.** A client call goes to the door as `/{svc}[/{key}]/{handler}[/send]`. A name the door does not serve goes to the local runner instead ([durable execution](durable-execution.md)).
7. **Finish.** `/rt/finish {id, attempt, value}` or `{error, terminal, retry}`. A 409 means the lease was lost: another attempt holds the call, and this result is dropped.

## Edge cases

- **Mac asleep.** No claims; calls wait in wren's Postgres. A call held at sleep loses its lease and wren gives it out again.
- **Door down at finish.** Tries every 5 s for a minute (12 tries), then gives up. The lease lapses and wren runs the call again.
- **A rerun after a lost lease.** The handler runs again from the top. Keyed writes stay once through the [idempotency keys](idempotency-keys.md) journal; reads simply repeat.
- **Unknown handler.** Finishes at once with a terminal 404.
- **Unserved `ctx` method.** Any `ctx` method not listed above throws by name.
- **Stop.** `stop()` stops claiming; calls in hand run to their end.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Pull-based worker: desk polls wren's door (/rt/*)](../decisions/2026-11-09-desk-pulls-from-wren-door.md)
<!-- /used-by -->
