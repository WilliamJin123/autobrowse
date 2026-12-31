---
title: "Sandboxed codegen: LLM-written row extractors run offline on a copy of the markup"
covers: [src/agent/records.ts, src/browser/records.ts]
verified: 259e14c7
---
## In one line

A model writes a JS extractor once, in a write-run-check loop. The code runs only in a fresh headless Chromium on a copy of the page's markup, with no cookies, no network and a 15 s limit. Later runs reuse the kept code and need no model.

## The pattern

Generate-and-test codegen: the model writes code, a harness runs it, a check judges the output, and the error goes back for another round. Model output is untrusted code, so it runs isolated: no credentials, no egress, a time limit. Reference: [OWASP LLM05, improper output handling](https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/).

## How it works here

1. **Snapshot.** `snapshot()`: `page.content()` with every `<script>` removed and a `<base href>` added, so relative links resolve.
2. **Eye.** `writeRecords()` in `src/agent/records.ts`: the model reads the page text and copies at most 3 rows (`SAMPLE`): first, middle and last. No rows: stop.
3. **Skeleton.** A DOM outline (tag, id, classes, selector attributes, own text; look-alike siblings folded; at most 60k chars) is made in the sandbox.
4. **Write, run, check.** Up to 3 rounds (`ROUNDS`):
   - the model writes a body for `function (root) {...}`;
   - `runExtractor()` runs it in the sandbox, then strings, trims and caps each value at 4,000 chars;
   - `checkRows()` fails no rows, or a required field empty on more than 20% of rows;
   - `missedSample()` fails if the code missed more than 1/3 of the eye's rows;
   - a failure goes back as "your last code ... failed: <reason>".
5. **Keep.** The op holds the code, the sample and a floor `min` = half the rows found. Run time (`records()`) reads with no model and throws below the floor. In a walk, heal rewrites the code ([heal at the break](../decisions/2026-09-21-heal-at-the-break.md)).
6. **Sandbox.** `inSandbox()`: a new Chromium per call (~0.5 s), then `setContent` and `evaluate`:
   - `page.route("**/*")` aborts each HTTP request (fetch, XHR, images, beacons);
   - a proxy on dead port 9, loopback included, stops WebSockets;
   - `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` stops WebRTC UDP;
   - `--host-resolver-rules=MAP * ~NOTFOUND` fails every name lookup, so no DNS query carries data out;
   - a 15 s timer closes the browser: a loop that never ends throws "ran past 15s".
7. **Feeds.** With `max`, `scrollCollect` scrolls the real page and re-snapshots. Each read runs in a new sandbox; rows are deduped by the key field.

## Edge cases

- **Leaks found 12-02.** `page.route` alone let a WebSocket and STUN packets out. Model code that a page's text steers could have sent the signed-in markup out. The dead proxy and the WebRTC flag close both; `test/records.test.ts` checks it. The DNS rule closes name lookups, which that IP-only test did not cover. `routeWebSocket` did not hold after `setContent`.
- **Not a full boundary.** The sandbox is a Chromium renderer on the worker Mac, not a VM. A Chromium exploit escapes it.
- **CSP.** `evaluate` takes a string, so a page's CSP that bans `eval` does not apply.
- **Content only in the live page.** A canvas, a closed shadow root or state held in JS is not in `page.content()`, so the extractor cannot read it.
- **No async in the code.** The prompt bans timers and network; the sandbox enforces only the network part.

## Used by

<!-- used-by: made by record.mjs --write; do not edit -->
- [LLM-generated list extractors, run in a network-isolated sandbox](../decisions/2026-10-05-ai-written-extractors-in-sandbox.md)
- [Act journal: replay of agent code, at-most-once acts, a halt on an unclear act](act-journal.md) (note)
<!-- /used-by -->
