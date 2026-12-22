/**
 * A Google search as a person sees it: the AI Overview (its answer and the
 * sources it cites), every organic result, the ads, and "People also ask".
 * Google has no search API for new callers, and its page is the thing worth
 * auditing, so this is a browser leg (`web GET /google`). Google answers a
 * datacenter IP with /sorry (a reCAPTCHA), so it runs on the Mac's worker.
 *
 * Mapped 2026-09-29 in explore, signed out. Result links are `/goto?url=<an
 * opaque token>`: the target is not in the page, so each one is resolved by
 * one request that reads the redirect and never loads the target. The AI
 * Overview streams in after the results and hides half its answer behind
 * "Show more"; its inline chips (a site name, "+1") and its source cards
 * ("<title>. Opens in new tab.", or "<title>, Video, watch on YouTube") are
 * cut out of the answer and returned as `sources`; the cards render last, so
 * the read repeats until they are in and the answer stops growing. Class names are Google's obfuscated ones, so each read has a
 * structural fallback (an `a h3`, the longest text block, a `data-q`).
 */
import { apply, type FacetInput } from "../../sites/facets/core.js";
import { GOOGLE_SEARCH } from "../../sites/facets/sets.js";
import { defineFlow, type FlowPage } from "../flow.js";
import { pageCall } from "../page-world.js";

export const GOOGLE = "https://www.google.com";
const RESULTS_MS = 15_000;
/** The Overview streams in after the results; past this it is not coming. */
const OVERVIEW_MS = 6_000;
const SETTLE_MS = 800;
const PER_PAGE = 10;
const MAX_PAGES = 3;
const RESOLVE_AT_ONCE = 6;

export type SearchInput = FacetInput<typeof GOOGLE_SEARCH> & {
  q: string;
  /** Organic results wanted, 1-30: past 10, the next pages are read too. */
  n?: number;
  /** Interface language (`hl`), default en. */
  hl?: string;
  /** Country (`gl`), e.g. us or ca; unset, Google picks by IP. */
  gl?: string;
};

export interface Source {
  title: string;
  url: string | null;
}

export interface Overview {
  /** The answer as text, chips and source cards cut out. */
  text: string;
  sources: Source[];
}

export interface Result {
  position: number;
  title: string;
  url: string | null;
  /** The site's name as Google shows it: "Mailshake". */
  site: string | null;
  /** The breadcrumb Google shows: "https://www.signitic.com › Home › Resources". */
  shown: string | null;
  snippet: string | null;
  /** The date Google prints before the snippet: "Aug 21, 2026". */
  date: string | null;
}

export interface Ad {
  title: string;
  url: string | null;
  shown: string | null;
}

export interface Serp {
  query: string;
  overview: Overview | null;
  results: Result[];
  ads: Ad[];
  /** "People also ask". */
  questions: string[];
}

/** What the page script reads, hrefs still Google's. */
export interface RawSerp {
  overview: { text: string; sources: Array<{ title: string; href: string }> } | null;
  results: Array<{
    title: string;
    href: string;
    site: string | null;
    shown: string | null;
    snippet: string | null;
    date: string | null;
  }>;
  ads: Array<{ title: string; href: string; shown: string | null }>;
  questions: string[];
}

/** The search URL for one page of results. */
export function searchUrl(i: SearchInput, page = 0): string {
  const q = new URLSearchParams({ q: i.q, hl: i.hl ?? "en" });
  if (i.gl) q.set("gl", i.gl);
  if (page) q.set("start", String(page * PER_PAGE));
  return apply(new URL(`${GOOGLE}/search?${q}`), GOOGLE_SEARCH, i).toString();
}

/**
 * Where a result link goes. A plain link is itself; `/url?q=` carries it;
 * `/goto?url=` does not, so the resolver asks Google (one request, the
 * redirect read, the target never loaded). Null when nothing says.
 */
export async function targetOf(
  href: string,
  resolve: (abs: string) => Promise<string | null>,
): Promise<string | null> {
  if (!href) return null;
  const abs = new URL(href, GOOGLE);
  if (!/(^|\.)google\.[a-z.]+$/.test(abs.hostname)) return abs.href;
  if (abs.pathname === "/url") return abs.searchParams.get("q") ?? abs.searchParams.get("url");
  if (abs.pathname === "/goto" || abs.pathname === "/aclk") return resolve(abs.href);
  return abs.href;
}

/** A redirect's target from its answer: the Location header, else a refresh or script in the body. */
export function redirectTarget(location: string | undefined, body: string): string | null {
  const found =
    location ??
    body.match(/<meta\b(?=[^>]*http-equiv=["']?refresh)[^>]*url=([^"'>]+)/i)?.[1] ??
    body.match(/location\.replace\(["']([^"']+)["']\)/)?.[1] ??
    null;
  if (!found) return null;
  const url = found.replace(/&amp;/g, "&").replace(/\\x3d/g, "=").replace(/\\x26/g, "&");
  return /^https?:\/\//.test(url) ? url : null;
}

/** Every href once, a few at a time; a miss is null, never an error. */
async function resolveAll(
  hrefs: string[],
  resolve: (abs: string) => Promise<string | null>,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const todo = [...new Set(hrefs)];
  const next = async () => {
    for (let h = todo.shift(); h !== undefined; h = todo.shift())
      out.set(h, await targetOf(h, resolve).catch(() => null));
  };
  await Promise.all(Array.from({ length: RESOLVE_AT_ONCE }, next));
  return out;
}

/** Pages of raw reads into one Serp: results numbered and cut to `n`, links resolved. */
export async function serpOf(
  query: string,
  pages: RawSerp[],
  n: number,
  resolve: (abs: string) => Promise<string | null>,
): Promise<Serp> {
  const first = pages[0];
  const seen = new Set<string>();
  const results = pages
    .flatMap((p) => p.results)
    .filter((r) => !seen.has(r.href) && seen.add(r.href))
    .slice(0, n);
  const ads = pages.flatMap((p) => p.ads);
  const sources = first?.overview?.sources ?? [];
  const urls = await resolveAll(
    [...results.map((r) => r.href), ...ads.map((a) => a.href), ...sources.map((s) => s.href)],
    resolve,
  );
  const at = (h: string) => urls.get(h) ?? null;
  return {
    query,
    overview: first?.overview
      ? {
          text: first.overview.text,
          sources: sources.map((s) => ({ title: s.title, url: at(s.href) })),
        }
      : null,
    results: results.map(({ href, ...r }, i) => ({ position: i + 1, ...r, url: at(href) })),
    ads: ads.map(({ href, ...a }) => ({ ...a, url: at(href) })),
    questions: [...new Set(pages.flatMap((p) => p.questions))].filter(
      (q) => q.toLowerCase() !== query.toLowerCase(),
    ),
  };
}

/**
 * Google's own words for a query with no match (asked in English, the default
 * `hl`). "No results found for" is the quoted query's miss: what follows is a
 * looser query's results (quotes dropped), not answers to the one asked.
 * Whole lines only, so a snippet quoting the phrase does not count.
 */
export const NO_MATCH =
  /^(Your search - .+ - did not match any documents\.|No results found for .+\.)$/m;

export const noMatch = (pageText: string): boolean => NO_MATCH.test(pageText);

/** What the page settled into within `RESULTS_MS`: null when neither (a block, a wall, a slow load). */
async function landed(fp: FlowPage): Promise<"results" | "none" | null> {
  for (let t = 0; t < RESULTS_MS; t += SETTLE_MS) {
    const got = await pageCall(fp.page, "google.landed", {
      noMatch: NO_MATCH.source,
      flags: NO_MATCH.flags,
    });
    if (got) return got;
    await fp.wait(SETTLE_MS);
  }
  return null;
}

const NOTHING: RawSerp = { overview: null, results: [], ads: [], questions: [] };

/** New IPs asked for on one /sorry page before the captcha (`browser/egress`). */
const NEW_IPS = 2;
const onSorry = (fp: FlowPage) => /\/sorry\//.test(fp.url());

/**
 * Past Google's /sorry check (a reCAPTCHA): a fresh IP from a rotating exit
 * first (free, and a carrier IP usually passes), then the solver, then a person.
 */
async function pastSorry(fp: FlowPage, url: string): Promise<void> {
  for (let i = 0; i < NEW_IPS && onSorry(fp); i++) {
    if (!(await fp.newIp())) break;
    await fp.open(url);
  }
  if (!onSorry(fp)) return;
  const got = await fp.captcha();
  if (!got.solved) fp.human(`google: the "unusual traffic" check is a person's (${got.reason})`);
  if (onSorry(fp)) fp.human("google: still on the unusual-traffic page after the captcha");
}

/** "Show more" inside the Overview, if it is folded; then let it settle. */
async function unfoldOverview(fp: FlowPage): Promise<void> {
  const clicked = await pageCall(fp.page, "google.unfoldOverview");
  if (clicked) await fp.wait(SETTLE_MS);
}

async function readPage(fp: FlowPage, url: string, overview: boolean): Promise<RawSerp> {
  await fp.open(url);
  await pastSorry(fp, url);
  if (await fp.has({ role: "button", name: "/^accept all$/i" }, 1_000))
    await fp.act(
      { kind: "click" },
      { role: "button", name: "/^accept all$/i" },
      { goal: "cookies" },
    );
  // A query nothing matches is an answer (no results), not a failure: 7 of 12 site: lookups were (2026-10-03).
  const got = await landed(fp);
  if (got === "none") return NOTHING;
  if (got === null) throw new Error(`google: no results page at ${fp.url()}`);
  if (!overview || !(await fp.has({ text: "AI Overview" }, OVERVIEW_MS)))
    return pageCall(fp.page, "google.serp");
  await unfoldOverview(fp);
  return settled(fp);
}

/** Reads until the Overview's source cards are in and its answer stops growing, or `OVERVIEW_MS` passes. */
async function settled(fp: FlowPage): Promise<RawSerp> {
  let last: RawSerp = await pageCall(fp.page, "google.serp");
  for (let t = 0; t < OVERVIEW_MS; t += SETTLE_MS) {
    await fp.wait(SETTLE_MS);
    const now = await pageCall(fp.page, "google.serp");
    const same = now.overview?.text.length === last.overview?.text.length;
    last = now;
    if (same && now.overview?.sources.length) break;
  }
  return last;
}

export const googleSearch = defineFlow<SearchInput, Serp>({
  site: "web",
  name: "google",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, input) {
    const n = Math.min(Math.max(input.n ?? PER_PAGE, 1), PER_PAGE * MAX_PAGES);
    const pages: RawSerp[] = [];
    for (let p = 0; p < Math.ceil(n / PER_PAGE); p++) {
      const raw = await readPage(fp, searchUrl(input, p), p === 0);
      pages.push(raw);
      if (!raw.results.length) break;
    }
    const request = fp.page.context().request;
    return serpOf(input.q, pages, n, async (abs) => {
      const res = await request.get(abs, { maxRedirects: 0, timeout: 10_000 });
      return redirectTarget(res.headers().location, res.status() === 200 ? await res.text() : "");
    });
  },
});
