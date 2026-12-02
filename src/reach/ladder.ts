/**
 * The fetch ladder (designs/2026-10-18-fetch-ladder.md in wren): one URL, six
 * rungs, climbed only on a block signal.
 *
 *   plain        `fetch` with our UA
 *   impersonate  Chrome's TLS and HTTP/2 fingerprint and headers (`impit`)
 *   solve        the wall page's own scripts run offline (`./solver.ts`); their navigation sent as Chrome
 *   preview      a link-preview bot's UA (Slackbot, Facebook): sites serve previews to these
 *   render       the page in a stealth browser, profile `fetch`
 *   exit         the same, profile `fetch@exit`: out of the exit `EGRESS_SITES` maps to it
 *
 * A block is data (`Fetched.block`), never a thrown error. A 401, 404 or 410 is
 * an answer, not a block. Rungs are injected, so tests use fakes; `realRungs`
 * builds the live ones. Serves `web GET /fetch`. `solve` and `preview` after
 * sharp-search (github.com/Belluxx/sharp-search, MIT).
 */

import type { Render, RenderedPage } from "../browser/render.js";
import { fetchWithLookup } from "../share/fetch.js";
import { htmlText, looksLikeJsShell } from "./html.js";
import { checkUrl, followChecked, guardedLookup, NetRefused } from "./net-guard.js";
import { CookieJar, type Solver, type Step, solverAt, solverPath } from "./solver.js";

/** A desktop browser's name: some sites answer a bare fetch with a bot page. */
export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
export const TIMEOUT_MS = 30_000;

export const TIERS = ["plain", "impersonate", "solve", "preview", "render", "exit"] as const;
export type Tier = (typeof TIERS)[number];

/** What one rung got: the page as it came, whatever its status. `cookies`: its Set-Cookie lines (`solve` seeds its jar). */
export type Got = RenderedPage & { cookies?: string[] };

export interface Try {
  tier: Tier;
  status: number | null;
  block: string | null;
  ms: number;
}

export interface Fetched {
  /** As asked. */
  url: string;
  /** After redirects. */
  finalUrl: string;
  /** The answering rung's HTTP status. */
  status: number | null;
  /** Its content-type. */
  type: string | null;
  /** Its body, cut to `max`; "" when none. */
  html: string;
  /** Characters cut. */
  cut: number;
  /** The rung that answered: the usable page's; with none, the blocked page with the most text. */
  tier: Tier;
  /** null: a usable page; else that page's block, or the last rung's when no page came. */
  block: string | null;
  tries: Try[];
}

/* ---------------- blocks ---------------- */

/** Under this much visible text, a page is a wall, not a page. */
const THIN_TEXT = 1500;

/**
 * One bot wall's name and the markers it leaves in the page (lowercase). `thin`:
 * the marker alone is no wall on a page with real text (Turnstile guards many
 * contact forms), at any status.
 */
const FAMILIES: { block: string; markers: string[]; thin?: true }[] = [
  {
    block: "cloudflare",
    markers: [
      "cf-chl-",
      "cf_chl_opt",
      "/cdn-cgi/challenge-platform/",
      "<title>just a moment...</title>",
      "attention required! | cloudflare",
    ],
  },
  { block: "turnstile", markers: ["challenges.cloudflare.com/turnstile"], thin: true },
  { block: "akamai", markers: ["errors.edgesuite.net"] },
  { block: "datadome", markers: ["captcha-delivery.com", "datadome"] },
  { block: "perimeterx", markers: ["px-captcha", "_pxhd", "press & hold", "press &amp; hold"] },
  { block: "imperva", markers: ["_incapsula_resource", "incapsula incident id"] },
  { block: "sucuri", markers: ["sucuri_cloudproxy_js", "sucuri website firewall"] },
  { block: "aws-waf", markers: ["awswaf.com", "aws-waf-token"] },
  { block: "vercel", markers: ["vercel security checkpoint"] },
  { block: "kasada", markers: ["x-kpsdk"] },
  { block: "anubis", markers: ['id="anubis_version"', "anubis_challenge"] },
  { block: "akamai", markers: ['id="sec-if-cpt-container"', "/_sec/verify?provider="] },
];

const STATUS_BLOCKS = new Set([403, 429, 503]);

/**
 * The bot wall a page shows by its markers, or null. A marker counts only when
 * the status is 400 or more, or the visible text is thin: a real page with a
 * Turnstile contact form is not a wall. Render polls this while a challenge clears.
 */
export function challengeOf(page: Pick<Got, "status" | "html">): string | null {
  const html = page.html.toLowerCase();
  const thin = htmlText(page.html).text.length < THIN_TEXT;
  const counts = (page.status ?? 0) >= 400 || thin;
  if (!counts) return null;
  if (page.status === 403 && html.includes("reference #") && html.includes("access denied"))
    return "akamai";
  const has = (f: { markers: string[]; thin?: true }) =>
    (thin || !f.thin) && f.markers.some((m) => html.includes(m));
  return FAMILIES.find(has)?.block ?? null;
}

/**
 * Why a page is not usable, or null. A marker beats a bare status; a shell (words
 * live in JavaScript) and a sparse page (a script check) are the last tests, only on
 * a page that answered.
 */
export function blockOf(page: Pick<Got, "status" | "html" | "type">): string | null {
  const marker = challengeOf(page);
  if (marker) return marker;
  if (page.status !== null && STATUS_BLOCKS.has(page.status)) return `status-${page.status}`;
  if ((page.status ?? 200) >= 400) return null;
  const isHtml = /html/i.test(page.type ?? "") || /^\s*</.test(page.html);
  if (!isHtml) return null;
  const { text } = htmlText(page.html);
  if (looksLikeJsShell(page.html, text)) return "shell";
  if (isSparse(page.html, text)) return "sparse";
  return null;
}

/** Under this much text and these few links, a page with scripts is a script check (sharp-search's test). */
const SPARSE_TEXT = 1000;
const SPARSE_LINKS = 10;

/** Scripts, next to no words, next to no links out: a check that runs in JavaScript (Reddit's, Fastly's). */
function isSparse(html: string, text: string): boolean {
  if (text.length >= SPARSE_TEXT || !/<script/i.test(html)) return false;
  let links = 0;
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']?([^"'\s>]*)/gi)) {
    const href = (m[1] ?? "").toLowerCase();
    if (href && !/^(#|javascript:|mailto:|tel:)/.test(href) && ++links >= SPARSE_LINKS)
      return false;
  }
  return true;
}

/**
 * Walls `solve` skips: fingerprint or behaviour checks, or proof of work in a fetched script or
 * a worker. 0 cleared of 36 in the bench (WA-1521, 12-02); anubis passes at `preview`.
 */
const BROWSER_ONLY = new Set([
  "cloudflare",
  "datadome",
  "perimeterx",
  "kasada",
  "aws-waf",
  "imperva",
  "anubis",
]);

/** A wall page the offline solver may clear: it has scripts and is not browser-only. */
export const solvable = (block: string, page: Pick<Got, "html"> | null): boolean =>
  !!page && !BROWSER_ONLY.has(block) && /<script/i.test(page.html);

/**
 * The rung after a block, or null to stop. A shell skips `impersonate`: a different
 * TLS fingerprint gets the same shell. `solve` runs only on a page it may clear.
 * Past `exit` there is nothing.
 */
export function nextRung(
  tier: Tier,
  block: string | null,
  page: Pick<Got, "html"> | null = null,
): Tier | null {
  const after = (t: Tier): Tier | null => TIERS[TIERS.indexOf(t) + 1] ?? null;
  // a shell or a script check is the same under another fingerprint: solve the page in hand
  let next = tier === "plain" && (block === "shell" || block === "sparse") ? "impersonate" : tier;
  next = after(next) as Tier;
  if (next === "solve" && !(block && solvable(block, page))) next = "preview";
  return next;
}

/** A rung that came back with no page of its own (`solve` found no navigation): the climb goes on. */
export class NoPage extends Error {
  readonly block: string;
  constructor(block: string, message: string) {
    super(message);
    this.block = block;
    this.name = "NoPage";
  }
}

/** Below this much visible text a `preview` answer is a stub (meta tags only): climb on. */
export const PREVIEW_FLOOR = THIN_TEXT;

/* ---------------- transport ---------------- */

/** The host or the line failed before a page came. `reset` climbs; `unreachable` stops. */
export class Transport extends Error {
  readonly kind: "reset" | "unreachable";
  constructor(kind: "reset" | "unreachable", message: string, cause?: unknown) {
    super(message, { cause });
    this.kind = kind;
    this.name = "Transport";
  }
}

/** The `exit` rung has no exit: `fetch@exit` is not in `EGRESS_SITES`. */
export class NoExit extends Error {
  constructor() {
    super("no exit mapped for fetch@exit (EGRESS_SITES=fetch@exit:<name>)");
    this.name = "NoExit";
  }
}

const DEAD =
  /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|timeout|timed out|refused|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_TIMED_OUT|ERR_ADDRESS_UNREACHABLE|ERR_INTERNET_DISCONNECTED/i;
const RESET =
  /ECONNRESET|EPIPE|ECONNABORTED|EPROTO|UND_ERR_SOCKET|ERR_SSL|ERR_TLS|ERR_CONNECTION_(RESET|CLOSED)|reset by peer|connection (reset|closed|aborted)|socket hang up|other side closed|handshake|\btls\b|\bssl\b|certificate/i;

/** Names a thrown fetch failure by what it says and what its causes say; null for anything else. */
export function transportOf(e: unknown): Transport["kind"] | null {
  if (e instanceof Transport) return e.kind;
  const said: string[] = [];
  for (let c: unknown = e, hops = 0; c && hops < 5; hops++) {
    const err = c as {
      name?: string;
      message?: string;
      code?: string;
      constructor?: { name?: string };
    };
    said.push(err.constructor?.name ?? "", err.name ?? "", err.code ?? "", err.message ?? "");
    c = (c as { cause?: unknown }).cause;
  }
  const text = said.join(" ");
  if (DEAD.test(text)) return "unreachable";
  if (RESET.test(text)) return "reset";
  return null;
}

/* ---------------- pacing ---------------- */

const sleepFor = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const HOST_GAP_MS = 2_000;

/** At least `gapMs` between two requests to one host, across rungs. In process. */
export class HostGap {
  private readonly next = new Map<string, number>();
  private readonly gapMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(
    gapMs: number = HOST_GAP_MS,
    now: () => number = Date.now,
    sleep: (ms: number) => Promise<void> = sleepFor,
  ) {
    this.gapMs = gapMs;
    this.now = now;
    this.sleep = sleep;
  }

  /** Books the host's next slot at once, so callers that overlap queue instead of racing. */
  async wait(host: string): Promise<void> {
    const t = this.now();
    if (this.next.size > 1_000) for (const [h, at] of this.next) if (at <= t) this.next.delete(h);
    const at = Math.max(t, this.next.get(host) ?? 0);
    this.next.set(host, at + this.gapMs);
    if (at > t) await this.sleep(at - t);
  }
}

const processGap = new HostGap();

/* ---------------- climb ---------------- */

/** One rung. `before`: the last page the climb got (`solve` works on it), or null. */
export type Rung = (url: string, before: Got | null) => Promise<Got>;

/**
 * The rungs a climb may use. A missing `solve` or `preview` is stepped over. A
 * missing `render` ends the climb before it with the block as found. A missing
 * `exit` beside a `render` is block `no-exit`.
 */
export interface Rungs {
  plain: Rung;
  impersonate: Rung;
  solve?: Rung;
  preview?: Rung;
  render?: Rung;
  exit?: Rung;
}

export interface ClimbDeps {
  gap?: HostGap;
  now?: () => number;
}

export const FETCH_MAX = { min: 10_000, max: 5_000_000, def: 2_000_000 } as const;

const STEPPED_OVER: ReadonlySet<Tier> = new Set(["solve", "preview"]);

/** The first rung to run at or after `from`: missing optional rungs are stepped over; no browser starts a `render` ask at `impersonate`. */
function startAt(from: Tier, rungs: Rungs): Tier {
  if ((from === "render" || from === "exit") && !rungs.render) return "impersonate";
  // solve runs on a wall in hand: a remembered `solve` climbs to it again
  if (from === "solve" && rungs.solve) return "plain";
  let t: Tier | null = from;
  while (t && STEPPED_OVER.has(t) && !rungs[t]) t = TIERS[TIERS.indexOf(t) + 1] ?? null;
  return t ?? from;
}

const textOf = (got: Got) => htmlText(got.html).text.length;

export async function climb(
  url: string,
  o: { from?: Tier; max?: number },
  rungs: Rungs,
  deps: ClimbDeps = {},
): Promise<Fetched> {
  const gap = deps.gap ?? processGap;
  const now = deps.now ?? Date.now;
  const max = o.max ?? FETCH_MAX.def;
  const host = new URL(url).host;
  const tries: Try[] = [];
  /** Every page that came, with its block; the answer is picked from these. */
  const pages: { tier: Tier; got: Got; block: string | null }[] = [];
  let last: Got | null = null;
  let lastTier: Tier = "plain";
  let block: string | null = null;
  let tier: Tier | null = startAt(o.from ?? "plain", rungs);

  while (tier) {
    const rung = rungs[tier];
    if (!rung) {
      if (STEPPED_OVER.has(tier)) {
        tier = nextRung(tier, block, last);
        continue;
      }
      // Past `render` with no exit: say so. Without a browser at all, stop as found.
      if (tier === "exit" && rungs.render) {
        tries.push({ tier, status: null, block: "no-exit", ms: 0 });
        block = "no-exit";
        lastTier = tier;
      }
      break;
    }
    await gap.wait(host);
    const t0 = now();
    lastTier = tier;
    try {
      const got = await rung(url, last);
      block = blockOf(got);
      // A preview stub (meta tags, no body) is no better than the wall before it.
      if (!block && tier === "preview") {
        const best = Math.max(0, ...pages.map((p) => textOf(p.got)));
        if (textOf(got) < Math.max(PREVIEW_FLOOR, best + 1)) block = "preview-thin";
      }
      pages.push({ tier, got, block });
      last = got;
      tries.push({ tier, status: got.status, block, ms: now() - t0 });
    } catch (e) {
      if (e instanceof NoPage) {
        tries.push({ tier, status: null, block: e.block, ms: now() - t0 });
        // the wall as it was decides the next rung
        tier = nextRung(tier, block, last);
        continue;
      }
      if (e instanceof NoExit) {
        tries.push({ tier, status: null, block: "no-exit", ms: now() - t0 });
        block = "no-exit";
        break;
      }
      const kind = transportOf(e);
      if (!kind) throw e;
      tries.push({ tier, status: null, block: kind, ms: now() - t0 });
      block = kind;
      if (kind === "unreachable") break;
    }
    if (!block) break;
    tier = nextRung(tier, block, last);
  }

  // A usable page answers; else the blocked page with the most words (the later on a tie), its block with it.
  const usable = pages.find((p) => !p.block);
  const shown =
    usable ??
    pages.reduce<(typeof pages)[number] | null>(
      (best, p) => (!best || textOf(p.got) >= textOf(best.got) ? p : best),
      null,
    );
  const got = shown?.got ?? null;
  const html = got?.html.slice(0, max) ?? "";
  return {
    url,
    finalUrl: got?.finalUrl ?? url,
    status: got?.status ?? null,
    type: got?.type ?? null,
    html,
    cut: (got?.html.length ?? 0) - html.length,
    tier: shown?.tier ?? lastTier,
    block: shown ? shown.block : block,
    tries,
  };
}

/* ---------------- live rungs ---------------- */

const gotOf = async (res: {
  url: string;
  status: number;
  headers: { get(name: string): string | null; getSetCookie?(): string[] };
  text(): Promise<string>;
}): Promise<Got> => {
  const cookies = res.headers.getSetCookie?.() ?? [];
  return {
    finalUrl: res.url,
    status: res.status,
    type: res.headers.get("content-type"),
    html: await res.text(),
    ...(cookies.length ? { cookies } : {}),
  };
};

/** A refusal stays a refusal (one sits under undici's "fetch failed"); else as `named`. */
const refusedOrNamed = (e: unknown): never => {
  for (let c: unknown = e, hops = 0; c && hops < 5; hops++) {
    if (c instanceof NetRefused) throw c;
    c = (c as { cause?: unknown }).cause;
  }
  return named(e);
};

/** A transport failure becomes a `Transport`; anything else stays what it was. */
const named = (e: unknown): never => {
  const kind = transportOf(e);
  if (!kind) throw e;
  throw e instanceof Transport
    ? e
    : new Transport(kind, e instanceof Error ? e.message : String(e), e);
};

let impit: Promise<import("impit").Impit> | undefined;
/**
 * One Chrome-shaped client for the process (its connection pool); loaded on first use, a native
 * module. Redirects by hand: each hop passes the net guard first.
 */
const chrome = () =>
  (impit ??= import("impit").then(
    ({ Impit }) => new Impit({ browser: "chrome", timeout: TIMEOUT_MS, followRedirects: false }),
  ));

/** The plain rung's fetch: its connect lookup refuses blocked addresses (DNS rebinding). */
const guardedFetch = fetchWithLookup(guardedLookup());

/** The link-preview bots sites let through (Slack's, Facebook's), tried in order. */
export const PREVIEW_AGENTS = [
  "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
] as const;

/** Rounds of solving: a wall may answer the first solution with a second wall. */
const SOLVE_ROUNDS = 2;

/** `solve`: the wall's scripts run offline; their navigation goes out as Chrome, with this climb's own jar. */
function solveRung(solver: Solver): Rung {
  return async (url, before) => {
    const jar = new CookieJar();
    const { Impit } = await import("impit");
    const client = new Impit({
      browser: "chrome",
      timeout: TIMEOUT_MS,
      followRedirects: false,
      cookieJar: jar,
    });
    const get = async (u: string) => {
      const res = await followChecked(u, (v) => client.fetch(v));
      return { ...(await gotOf(res)), finalUrl: res.finalUrl };
    };
    try {
      if (before) for (const c of before.cookies ?? []) jar.setCookie(c, before.finalUrl);
      let page: Got = before ?? (await get(url));
      for (let round = 0; round < SOLVE_ROUNDS; round++) {
        const step: Step | null = /<script/i.test(page.html)
          ? await solver({ url: page.finalUrl, html: page.html })
          : null;
        if (!step) {
          if (round === 0) throw new NoPage("unsolved", "the page's scripts made no navigation");
          break;
        }
        const from = new URL(page.finalUrl);
        const send = async (c: { method?: string; url?: string; body?: string; type?: string }) => {
          const to = new URL(c.url ?? from.toString(), from);
          // a wall only ever sends you back to its own site
          if (to.origin !== from.origin)
            throw new NoPage("unsolved", `request off-site: ${to.origin}`);
          await checkUrl(to.toString());
          return {
            to,
            res: await client.fetch(to.toString(), {
              method: (c.method ?? "GET").toUpperCase() as "GET",
              ...(c.body !== undefined ? { body: c.body } : {}),
              ...(c.type ? { headers: { "content-type": c.type } } : {}),
            }),
          };
        };
        if (step.cookie) jar.setPairs(step.cookie, from.toString());
        // in-place POSTs first (their answers set the pass cookie), then the navigation or a reload
        for (const call of step.calls ?? []) await send(call);
        const { to, res } = await send(step.url ? step : { url: page.finalUrl });
        const hop = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
        const next: Got = hop
          ? await get(new URL(hop, to).toString())
          : { ...(await gotOf(res)), finalUrl: to.toString() };
        page = next;
        if (!blockOf(page)) break;
      }
      return page;
    } catch (e) {
      if (e instanceof NoPage) throw e;
      return refusedOrNamed(e);
    }
  };
}

/** `preview`: as each link-preview bot in turn, a gap apart; the first usable answer, else the one with most text. */
function previewRung(f: typeof fetch, sleep = sleepFor): Rung {
  return async (url) => {
    let best: Got | null = null;
    for (const [i, agent] of PREVIEW_AGENTS.entries()) {
      if (i > 0) await sleep(HOST_GAP_MS);
      try {
        const res = await followChecked(url, (u) =>
          f(u, {
            headers: { "User-Agent": agent, Accept: "text/html,*/*" },
            redirect: "manual",
            signal: AbortSignal.timeout(TIMEOUT_MS),
          }),
        );
        const got = { ...(await gotOf(res)), finalUrl: res.finalUrl };
        if (!blockOf(got) && textOf(got) >= PREVIEW_FLOOR) return got;
        if (!best || textOf(got) > textOf(best)) best = got;
      } catch (e) {
        if (i === PREVIEW_AGENTS.length - 1 && !best) return refusedOrNamed(e);
      }
    }
    return best as Got;
  };
}

/**
 * The live rungs. `fetch` is the plain and preview rungs' (tests pass a fake); `render` is the
 * api leg's browser; `solver` defaults to the built one (none built: no `solve` rung).
 */
export function realRungs(deps: {
  fetch?: typeof fetch;
  render?: Render;
  solver?: Solver | null;
}): Rungs {
  const f = deps.fetch ?? guardedFetch;
  const render = deps.render;
  const solver = deps.solver === undefined ? solverAt(solverPath()) : deps.solver;
  return {
    plain: async (url) => {
      try {
        const res = await followChecked(url, (u) =>
          f(u, {
            headers: { "User-Agent": UA, Accept: "text/html,*/*" },
            redirect: "manual",
            signal: AbortSignal.timeout(TIMEOUT_MS),
          }),
        );
        return { ...(await gotOf(res)), finalUrl: res.finalUrl };
      } catch (e) {
        return refusedOrNamed(e);
      }
    },
    impersonate: async (url) => {
      try {
        const client = await chrome();
        const res = await followChecked(url, (u) => client.fetch(u));
        return { ...(await gotOf(res)), finalUrl: res.finalUrl };
      } catch (e) {
        return refusedOrNamed(e);
      }
    },
    ...(solver ? { solve: solveRung(solver) } : {}),
    preview: previewRung(f),
    ...(render
      ? {
          render: (url) => render(url, { profile: "fetch" }),
          exit: (url) => render(url, { profile: "fetch@exit" }),
        }
      : {}),
  };
}
