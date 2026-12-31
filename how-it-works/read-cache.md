---
title: "Read cache: answers repeat GETs from memory, spends no cap"
covers: [src/sites/call-cache.ts, src/sites/facade.ts]
verified: 259e14c7
---
## In one line

The same GET, by the same account with the same input, answers from memory for the route's TTL (60 s default). It spends no cap, pace slot or token.

## The pattern

A read-through cache in front of a slow or metered source. A TTL bounds staleness; an LRU size bound caps memory. Writes invalidate what they may have changed. Reference: [lru-cache](https://github.com/isaacs/node-lru-cache).

## How it works here

1. **Key.** `callKey(site, account, route, input)` in `src/sites/call-cache.ts` builds `site|account|GET /path|<input>`. `stableJson` sorts object keys at every level, so field order never splits a key.
2. **When it is used** (`call()` in `src/sites/facade.ts`). Only for a GET with TTL > 0 that is not a send's `verify` read, an arm call or `fresh`. A route's `ttl` (seconds) overrides `CALL_TTL_MS = 60 s`.
3. **Hit.** `cache.get(key)` returns the kept answer. The call is marked as the `cache` leg. `replay()` returns a `structuredClone`, so a caller's edit never changes the next hit.
4. **Miss.** `cache.run(key, ttl, live)` runs the real call ([request coalescing](request-coalescing.md) shares it), then keeps:
   - every success;
   - a lasting refusal: 400, 404, 410, 422 (a dead post answers the same next time);
   - never an outage (5xx, timeout).
5. **Bounds.** `lru-cache` with `MAX_ENTRIES = 2000` and `MAX_BYTES = 64 MB`. Size is the answer's JSON length; an answer that is not JSON is never kept.
6. **Writes invalidate.** Any non-GET call by an account runs, then `clear(site|account|)` in a `finally`. That drops the account's kept reads, even when the write failed, because it may have gone through.

## Edge cases

- **A read in flight during a write.** It keeps nothing, because its answer may predate the write. Fixed in 94107fd; before that, it stored the old answer for up to the TTL.
- **Restart.** The cache is in process memory. The worker serves every prod call, so a restart starts empty.
- **Another account's reads** are never served: the account is part of the key.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Read cache (TTL/LRU), request coalescing, circuit breakers on API legs](../decisions/2026-11-12-kept-reads-and-breakers.md)
- [Request coalescing: identical GETs in flight share one upstream call](request-coalescing.md) (note)
<!-- /used-by -->
