# Proxy escalation: a blocked site moves to a proxy exit (2026-12-20)

Extends `2026-10-04-egress.md`. William, 12-20: "build B", and it "should obviously trigger only when a proxy adapter or proxy setup is connected like we have."

## Answer first

- Off unless a proxy exit is set up. With no `EGRESS_<NAME>` exit marked for escalation, nothing in this doc runs; behaviour is today's.
- Order per site: home line (`desk`), then the escalation exit (a sticky residential proxy, a new sticky session per run), then a person.
- A block on the home line marks the site hot for a while. The run ends with a retryable code; its retry, and every new browser for that site, launches behind the exit until the mark expires.
- Signed-in sites never escalate to a rotating or per-run exit. They may escalate only to an exit pinned to that account (`EGRESS_SITES` names it by hand).
- A daily GB cap on the exit; past it, escalation stops and the block goes to a person (money is William's call).

## Why

- Today `EGRESS_SITES` is a fixed map. A site blocks the home IP (SmartRecruiters' DataDome, 12-12..12-19: 9 runs dead), and nothing moves it until someone edits env.
- Residential bandwidth costs money ($1-8/GB). Proxying only blocked sites pays for blocks, not for every page.
- Chrome takes its proxy at launch (patchright persistent context), so a live page cannot switch. Escalation is per launch: the run that saw the block ends and its retry relaunches. The act journal already resumes runs.

## Config

- `EGRESS_ESCALATE=<exit>`: the exit blocked sites move to. Unset: escalation off.
- That exit is a normal `EGRESS_<NAME>` URL. `EGRESS_<NAME>_STICKY=<port range>`, for example `10000-10999`: a provider whose sticky sessions are per port (DataImpulse). Each launch takes the next port, so a run keeps one IP and the next run gets a new one. Without it the URL is used as is.
- `EGRESS_<NAME>_GB_DAY` (default 1): the daily cap.
- `EGRESS_<NAME>_MB_RUN` (default 50): one run's cap. Past it, every request is refused, the run stops with code `proxy_cap`, and the block goes to a person. One runaway page must not eat the day cap.
- `EGRESS_<NAME>_LAUNCHES_DAY` (default 5): proxied launches per site per day. Past it, `exitFor` returns home and blocks go to a person. A retry loop cannot burn bandwidth on a site the proxy cannot pass.
- `EGRESS_<NAME>_LEAN` (default on; `0` off): images, media and fonts stay off the line.
- `EGRESS_HOT_HOURS` (default 6): how long a site stays escalated after its last block. A clean run behind the exit does not shorten it; a block behind the exit too goes to a person.
- An explicit `EGRESS_SITES` entry beats escalation (a hand map is a decision).

Today's setup becomes: `EGRESS_RESI=<DataImpulse sticky US URL>`, `EGRESS_RESI_STICKY=10000-10999`, `EGRESS_ESCALATE=resi`, and `EGRESS_SITES` drops `smartrecruiters:resi`.

## What counts as a block

From signals autobrowse already names, recorded per (site, exit):
- DataDome: its ban frame (`t=bv`) or a slider that fails its solves (captcha code `banned` or the slider's give-up). Cloudflare: a 1020 or "you have been blocked" page, or a Turnstile that keeps failing. A 403 or 429 on the main document. A wall whose text says "unusual activity" or "automated".
- Not a block: a login wall, a 404, a 5xx, a site maintenance page (`DOWN`).

## Parts

1. `src/browser/blocks.ts`: `noteBlock(site, exit, code)` and `hotSites()` in a small JSON file under the state dir (one writer: the process that saw it; read at launch). Entries expire after `EGRESS_HOT_HOURS`.
2. `egress.ts`: `exitFor(profile)` returns the escalation exit when the site is hot, escalation is on, the site does not sign in (`deps.signsIn`), and the cap has room. The sticky port is picked per launch.
3. Where a run sees the block (explore's captcha and wall answers, the runner's open): note it and answer `{blocked: {code, next: "retry: the next launch goes through <exit>"}}`. The careers agent's stop note and the runner's error carry a retryable code, so `dlq retry` or the runtime's own retry relaunches.
4. Bandwidth: behind a proxy exit, block images, media and fonts unless the flow needs them (an upload page, a captcha frame); count bytes per exit per day from CDP `Network.loadingFinished`. Past the cap: `exitFor` returns home, and a block answers `next: person`.
5. Match the exit: at launch behind an exit, look up its city once per sticky session (an ipinfo-style call through the proxy) and set the timezone and language from it, unless `EGRESS_<NAME>_TZ` is set.
6. `autobrowse browsers` and `doctor`: show hot sites, the exit each uses, and GB today per exit.

## Not in this

- Several providers or health scoring (option D). One exit today.
- Non-browser HTTP calls through an exit.
- Buying static ISP IPs for signed-in accounts (William's call).

## Tests

- `exitFor`: off with no `EGRESS_ESCALATE`; hot site gets the exit; signed-in site never; cap full returns home; hand map wins; sticky ports advance per launch.
- Block notes expire.
- A fixture page that answers 403, and one with a DataDome `t=bv` frame, mark the site hot; a 404 and a login wall do not.
- Byte counter stops escalation at the cap.

## Decision log

- 2026-12-20, William: harder cost gates. A per-run byte cap (`_MB_RUN`, 50), a per-site launch cap (`_LAUNCHES_DAY`, 5), one proxy try per run (a block behind the exit goes to a person, never back to the proxy). The day and launch counters live in one state file (`egress.json`) under a lock dir with an atomic rename: several processes run at once. Bytes are wire bytes (`encodedDataLength`).
- 2026-12-20, build: lean blocking is our own CDP `Fetch` client per page, by resource type, with captcha hosts let through. A Playwright route turns the HTTP cache off; `Network.setBlockedURLs` matches by URL only, lets navigations by, and also starved a cross-site frame's pictures in a probe. Bytes of cross-site frames (captchas) are not counted.
- 2026-12-20, build: the hand map stays as today (no block note). Any proxied launch (hand map or escalation) gets the sticky port, the meter and the run cap; only escalation reads the day and launch caps.
- 2026-12-20, build: an `autobrowse task` whose site moved ends as a glitch (exit 75, no strike), so wren's retry relaunches through the exit. The runner throws `IpBlocked` (code `ip_blocked`, retryable).
- 2026-12-20, build, left out: language from the exit's country (a CDP locale override risks a mismatch between `navigator.languages`, Accept-Language and Intl; a US exit and this Mac's English agree already); "unless the flow needs them" for an upload page (no flow asks yet; `_LEAN=0` turns it off per exit).
- 2026-12-20: option B of four (A fixed map, B escalate on block, C proxy every signed-out site, D provider pool). B pays only for blocks and learns per site; C wastes bandwidth on sites that never block; D is overkill at one provider. William: build B, gated on a proxy being set up.
