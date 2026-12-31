---
title: "Fetch ladder: six rungs per URL, climbed only on a block signal"
covers: [src/reach/ladder.ts, src/reach/solver.ts]
verified: 259e14c7
---
## In one line

`web GET /fetch` tries `plain → impersonate → solve → preview → render → exit` and climbs only when the page is a wall. A block is data on the result, never a thrown error.

## The pattern

Escalation ladder (graceful degradation in reverse): the cheapest transport first, a costlier one only on a detected failure. Block detection is a classifier over status and body. Reference: [sharp-search](https://github.com/Belluxx/sharp-search) (the `solve` and `preview` rungs).

## How it works here

1. **Rungs** (`TIERS`):
   - `plain`: `fetch` with a desktop Chrome UA, 30 s timeout;
   - `impersonate`: Chrome's TLS and HTTP/2 fingerprint and headers (`impit`);
   - `solve`: the wall page's own scripts run offline (`solver.ts`), 2 rounds; their navigation is sent as Chrome;
   - `preview`: a link-preview bot UA (Slackbot, Facebook);
   - `render`: real browser, profile `fetch`;
   - `exit`: the same through the site's egress exit (`fetch@exit`, `EGRESS_SITES`).
2. **Block?** (`blockOf`). A wall marker (cloudflare, datadome, akamai ...) counts on a status ≥ 400 or under 1,500 chars of text (Turnstile's only under 1,500). Else 403, 429, 503. Else on an HTML 2xx: a JS `shell`, or `sparse` (scripts, < 1,000 chars, < 10 links out). 401, 404, 410 are answers, not blocks.
3. **Next rung** (`nextRung`). A shell or sparse page at `plain` skips `impersonate` (same page under any fingerprint). `solve` runs only on a solvable wall: has scripts and is not browser-only (cloudflare, datadome, perimeterx, kasada, aws-waf, imperva, anubis: 0 of 36 cleared in the bench). A `preview` under 1,500 chars is a stub: climb on.
4. **Pace.** `HostGap`: at least 2 s between two rungs on one host.
5. **Result.** `Fetched` carries the answering `tier`, `block` (null = usable) and every `tries` row (tier, status, block, ms). With no usable page: the blocked page with the most text.

## Edge cases

- **Transport fault.** A reset climbs; an unreachable host stops.
- **Missing rung.** A missing `solve` or `preview` is stepped over. No browser: the climb ends before `render`; a start at `render` or `exit` falls back to `impersonate` (`startAt`).
- **SSRF.** Every URL and redirect passes `net-guard` (`checkUrl`, `guardedLookup`): no private addresses.
- **Body cap.** `FETCH_MAX` default 2 MB, max 5 MB; `cut` says how much was dropped.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [Fetch ladder: Deno-compiled sandbox runs wall scripts, link-preview UA rung](../decisions/2026-12-02-fetch-ladder-offline-solver.md)
- [Read rungs: site JSON with the session, then intercepted JSON, then the page](read-rungs.md) (note)
<!-- /used-by -->
