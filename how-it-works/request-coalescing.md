---
title: "Request coalescing: identical GETs in flight share one upstream call"
covers: [src/sites/call-cache.ts, src/sites/facade.ts]
verified: 259e14c7
---
## In one line

A GET that matches one already in flight (same site, account, route and input) waits on that call's promise. It makes no second request.

## The pattern

Also called request collapsing, or singleflight (Go's `x/sync/singleflight`). The first caller runs the work; concurrent callers with the same key join its result. It stops a thundering herd on a slow source. Reference: [singleflight](https://pkg.go.dev/golang.org/x/sync/singleflight).

## How it works here

1. **One map.** `callCache()` in `src/sites/call-cache.ts` keeps `inFlight: Map<key, Promise<Kept>>` beside the [read cache](read-cache.md). The key is the same `callKey`.
2. **Join.** In `call()` in `src/sites/facade.ts`: `get(key)` first; on a miss, `flying(key)`. If a promise is there, the caller awaits it and is marked as the `cache` leg.
3. **Lead.** Otherwise `run(key, ttl, fn)` starts the call and puts its promise in `inFlight` at once. `get`, `flying` and `run` run with no `await` between them, so two callers cannot both lead.
4. **Settle.** The promise resolves to `{ok, value}` or `{ok: false, error}`, never rejects. Each waiter gets a copy through `replay()`. An error is thrown again to every waiter.
5. **Clean up.** On settle, the leader removes its own `inFlight` entry, then keeps the answer under the read-cache rules.

```ts
const settled: Promise<Kept> = p.then((k) => {
  if (inFlight.get(key) !== settled) return k;  // cleared by a write, or replaced
  inFlight.delete(key);
  if (ttlMs > 0 && (k.ok || lastingError(k.error)) && sizeOf(k) < maxBytes)
    lru.set(key, k, { ttl: ttlMs });
  return k;
});
inFlight.set(key, settled);
```

## Edge cases

- **Shared errors.** Waiters share any error, outages too. Only lasting refusals are kept after settle.
- **Only cached reads coalesce.** A write, a `verify` read, an arm call, `fresh`, or TTL 0 skips both the cache and coalescing.
- **A write during the read.** `clear()` removes the in-flight entry, so later callers start a fresh read. The old read keeps nothing. Before 94107fd it stored its stale answer and deleted the new read's entry.
- **One process.** Coalescing is per worker process; two processes would each call.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Read cache (TTL/LRU), request coalescing, circuit breakers on API legs](../decisions/2026-11-12-kept-reads-and-breakers.md)
- [Read cache: answers repeat GETs from memory, spends no cap](read-cache.md) (note)
<!-- /used-by -->
