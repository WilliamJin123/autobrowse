---
title: "Circuit breaker: stops calling a failing API, diverts reads to the browser"
covers: [src/sites/breaker.ts, src/sites/facade.ts]
verified: 259e14c7
---
## In one line

After 5 upstream faults in a row on one token and route, the API leg opens: a GET with a browser leg reads through the browser, any other call fails fast with `Retry-After`.

## The pattern

A breaker sits in front of a dependency. Closed: calls pass and faults are counted. Open: calls are refused at once, without load on the failing side. Half-open: after a wait, one probe call tests the dependency; its result closes or reopens the breaker. Reference: [Martin Fowler, CircuitBreaker](https://martinfowler.com/bliki/CircuitBreaker.html).

## How it works here

1. **Keys.** The facade keeps one in-memory breaker map per process (`breakers()` in `src/sites/breaker.ts`, made once in `siteFacade()` in `src/sites/facade.ts`). Each API-leg call checks three keys, built from the token's kept name and the route path:
   - `app|<token>`: the app's daily quota. Checked only when the route also has a browser leg.
   - `quota|<token>|<route>`: this route's quota.
   - `fault|<token>|<route>`: this route's outages.
   The browser leg has no breaker; [caps and pace](../decisions/2026-10-29-caps-per-bucket.md) guard it.
2. **Before the call** (`live()` in `facade.ts`). `blocked(key)` returns the ms left, or null.
   - `app` open: the call takes the browser leg, any method.
   - `quota` or `fault` open: a GET with a browser leg takes the browser leg. Any other call throws `SiteError` 429 or 503, with `retryAfter` in seconds.
3. **Counting.** `upstreamFault(e)` is true for status 0 (no answer), 408 and 5xx. Each one calls `fault(fault|…)`. At `BREAK_AFTER = 5` in a row, the key opens for `BREAK_FIRST_MS = 30 s`.
4. **Any answer closes.** A 2xx, or a 4xx refusal (the site answered), calls `ok()` on every key the call checked. That deletes the key's state. A dead token (`TokenRefused`) does not.
5. **Backoff.** Each reopen doubles the open time: `firstMs × 2^(opens − 1)`, up to `BREAK_MAX_MS = 15 min`.
6. **Half-open probe.** When the open time ends, `blocked()` marks the next caller as the probe and returns null for it. Other callers get `PROBE_WAIT_MS = 5 s` and are diverted or refused, as in step 2. A failed probe reopens at once, with the doubled time. A fault of a call let through before the key opened (`began`) does not count, so calls that were already on their way never double it.
7. **429.** `trip()` opens `app|` and `quota|` until the time the API gives (`HttpError.resetAt`: `retry-after`, or X's `x-rate-limit-reset`; the later of the two), at least 30 s and not past the next UTC midnight. With no time given: `app|` until that midnight and `quota|` for 15 min. A GET with a browser leg then reads through the browser on that same call, taking a pace slot late. Other calls fail: a metered route answers 429 with the pause as `retryAfter`, so a keyed send ends `not_sent` (`refused`).

```ts
fault(key, why, began = now()) {
  const s = stateOf(key);
  if (s.openUntil && (!s.probing || began < s.probing)) return;   // open: only the probe's fault counts
  s.fails++;
  if (s.fails < after && !s.probing) return;   // closed: count only
  s.probing = 0;
  s.opens++;
  s.openUntil = now() + Math.min(maxMs, firstMs * 2 ** (s.opens - 1));
},
```

## Edge cases

- **A probe that never reports.** A cap can refuse the call after `blocked()` picked it. After `PROBE_STALE_MS = 60 s` the next caller becomes the probe.
- **The 429 midnight trip applies to every site.** The code comment names LinkedIn, but any API leg's 429 with no reset time trips `app|` until UTC midnight.
- **A short reset in a spent day.** X can name its 15 min window while the day's quota is gone: each window then costs one refused call.
- **Restart.** State lives in process memory. A worker restart closes every breaker.
- **No reader.** `breakers()` on the facade returns each key's state, but no CLI or UI shows it yet.
- **Why not a library.** [cockatiel and opossum](../decisions/2026-11-12-kept-reads-and-breakers.md) wrap the call. Here the facade picks the leg before the call and needs the exact reopen time for `Retry-After`.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Read cache (TTL/LRU), request coalescing, circuit breakers on API legs](../decisions/2026-11-12-kept-reads-and-breakers.md)
<!-- /used-by -->
