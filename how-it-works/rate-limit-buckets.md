---
title: "Rate-limit buckets: daily quota per account, retry budget, backoff holds, jittered pacing"
covers: [src/sites/caps.ts, src/sites/limits.ts, src/sites/facade.ts]
verified: 259e14c7
---
## In one line

Each site call takes named buckets from a per-account daily quota, all or none. Failures that reached the site spend a retry budget. An undone act holds the bucket on a backoff ladder. Browser calls are spaced with jitter.

## The pattern

Fixed-window quota: a counter per key that resets at a set time; over it, refuse with `Retry-After`, never queue. Retry budget: retries may spend only a set fraction over the normal load, so a broken flow stops by itself. Backoff steps: each repeat failure waits longer. Pacing with jitter spaces calls so they do not look scripted. References: [Google SRE, handling overload](https://sre.google/sre-book/handling-overload/), [AWS, backoff and jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/).

## How it works here

1. **Key.** `site | account | bucket`, account lowercased. A route says which buckets it takes (`use`, e.g. `{connect: 1}`). One account never spends another's quota.
2. **Limits.** `effective()` in `src/sites/limits.ts`: the site's code defaults, with `limits.json` over them bucket by bucket. Account caps match the credential name, or else its address. `capsPerKey` buckets scale with the live API keys in the ring.
3. **Order in `facade.ts`.** Each step refuses with 429 and seconds:
   - account hold (`ACCOUNT_HOLD "*"`) set: refuse every call for the account;
   - pace slot (browser calls only), before the count, so a paced refusal spends no quota. An API call that falls back to the browser takes its slot then;
   - `take()`: all buckets or none.
4. **Two counters.** `take()` adds `n` to `used` and to `tried`:
   - `used` must stay at or under the cap;
   - `tried` must stay under cap + max(1, ⌈cap × buffer⌉);
   - buffer (`RETRY_BUFFER`): 0.25 for acts, 0.5 for reads. A site (`SiteApi.retryBuffer`) or `limits.json` can set its own.
   - Refusal `retryAfter`: seconds to UTC midnight. Cap 0 means the bucket is off.
5. **Settle.**
   - Worked: counts stay. If `r.used()` says the call used less (no invite offered), give back and take the real count.
   - Already done at the site (`reach.already`): a try, not a use.
   - Failed after it reached the site: `giveBack(reached=true)` returns `used` and keeps `tried`.
   - Never reached (profile busy, browser down): both come back.
6. **Holds.** The site undid an act (a follow gone after reload): `hold()` refuses the bucket for 1, 3, 8, then 12 h (`HOLD_STEPS_MS`). Each undone probe climbs one step. A kept act (`kept()`) clears the hold. A hold forgotten a day after it ends (`HOLD_MEMORY_MS`) also resets the ladder. A page that shows the account limited holds `ACCOUNT_HOLD` from step 0; a ban starts at 12 h.
7. **Pace.** `slot()` books the next call `gapMs` + random(0..`jitterMs`) after the last one for the account. The caller sleeps until the slot. A slot more than `maxWaitMs` (120 s) out is refused.
8. **Storage.** `fileCaps()`: one JSON file, written tmp-per-pid + `rename`, each change under a lock dir `caps.json.lock` (`withLock`, `src/deps/file-lock.ts`). Every metered call (caller, route, outcome, bucket) goes to `caps-calls/<day>.jsonl`, kept 14 days.

## Edge cases

- **Missing vs corrupt file.** Missing means a fresh day. Corrupt throws: fail closed, never reset counts or holds.
- **Two processes.** The worker and a local CLI both open the caps file. Each op reads, changes and writes it under the lock, so no count is lost. A lock still taken after 6 s refuses the call before it acts. After the call, a give-back is skipped and the stricter count stays; a hold is written anyway. A lock older than 5 s belongs to a dead process and is taken over.
- **Bad `limits.json`.** Re-read on mtime change. A file that does not parse keeps the last good limits and logs once to stderr. Each `edit` appends before/after to `limits-changes.jsonl`.
- **Two credentials, one address.** Their account caps cannot be told apart: 500 until the call names the credential.
- **No durable retry.** A failure that reached the site ends the call. The caller decides; the buffer holds its retries. Cause: six reads ate 40 tries on 2026-10-01.
- **Fixed window, UTC.** A burst at 23:59 and 00:01 gets two days of quota. Sites count by their own clock, so caps sit under the site's real limit.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Rate limits per account and bucket; limits.json overrides code defaults](../decisions/2026-10-29-caps-per-bucket.md)
<!-- /used-by -->
