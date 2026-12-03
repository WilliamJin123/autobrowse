/**
 * Public pages that refuse plain clients (Google Scholar redirects, Indeed and Upwork answer
 * Cloudflare 403s) but render signed out in our browser (WA-1251.5 B, probed 11-10). Each
 * flow opens the page and reads it: the page's own state where it has one (Indeed's mosaic
 * job cards, Upwork's vuex store), whole; Scholar has none, so its markup.
 * From OpenCLI clis/google-scholar, clis/indeed, clis/upwork @9bc5f5c (their Upwork reads
 * `__NUXT__.state`, gone since Upwork moved to Nuxt 3: the store is on the app now).
 */
import { defineFlow, type FlowPage } from "../flow.js";
import { pageCall } from "../page-world.js";
import { AccessRefused } from "../session.js";

const READY_MS = 15_000;
const BLOCK_TITLE = /just a moment|attention required|access denied|unusual traffic|captcha/i;

/**
 * Polls `read` until it answers non-null; a challenge or a timeout refuses. A reader of the
 * page's own state (`window.mosaic`) is an `@main` page function: the isolated world lacks it.
 */
async function readWhenReady<T>(
  fp: FlowPage,
  what: string,
  read: () => Promise<T | null>,
): Promise<T> {
  const until = Date.now() + READY_MS;
  let lastError = "";
  for (;;) {
    const title = await fp.page.title().catch(() => "");
    if (BLOCK_TITLE.test(title) || /\/sorry\/|captcha/i.test(fp.url()))
      throw new AccessRefused("platform_blocked", `${what}: a bot check (${title || fp.url()})`);
    if (/\/(ab\/account-security\/login|nx\/login|account\/login)/.test(new URL(fp.url()).pathname))
      throw new AccessRefused("need_login", `${what}: the site asks for a sign-in`);
    // a navigation under the read throws; the next try reads the settled page
    const got = await read().catch((e: unknown) => {
      lastError = String(e).slice(0, 200);
      return null;
    });
    if (got !== null && got !== undefined) return got;
    if (Date.now() > until)
      throw new AccessRefused(
        "upstream_broken",
        `${what}: the page never showed its data in 15 s (at ${fp.url()}, "${title}"${lastError ? `; ${lastError}` : ""})`,
      );
    await fp.wait(500);
  }
}

/* ---------------- Google Scholar ---------------- */

export const SCHOLAR = "https://scholar.google.com";

export interface ScholarSearchInput {
  q: string;
  /** Offset into the results (Scholar's `start`). */
  start?: number;
  /** Per page, up to 20 (Scholar's `num`). */
  n?: number;
  /** Year range (`as_ylo`, `as_yhi`). */
  from?: number;
  to?: number;
  /** "date": newest first, last year only (Scholar's `scisbd`). */
  sort?: "relevance" | "date";
}

export interface ScholarHit {
  /** Scholar's own id for the result (`data-cid`). */
  cid: string | null;
  title: string;
  url: string | null;
  /** [PDF], [BOOK], [CITATION]. */
  kind: string | null;
  /** The grey line whole: "A Smith, B Lee - Journal, 2024 - publisher". */
  byline: string;
  authors: Array<{ name: string; user: string | null }>;
  year: number | null;
  snippet: string | null;
  citedBy: number;
  /** Id for `cites=` (who cites it) and `cluster=` (all versions). */
  citesId: string | null;
  versions: number | null;
  pdf: string | null;
}

export const scholarSearch = defineFlow<
  ScholarSearchInput,
  { url: string; total: string | null; hits: ScholarHit[] }
>({
  site: "google-scholar",
  name: "search",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, { q, start = 0, n = 10, from, to, sort = "relevance" }) {
    const p = new URLSearchParams({ q, hl: "en", num: String(Math.min(n, 20)) });
    if (start) p.set("start", String(start));
    if (from) p.set("as_ylo", String(from));
    if (to) p.set("as_yhi", String(to));
    if (sort === "date") p.set("scisbd", "1");
    const url = `${SCHOLAR}/scholar?${p}`;
    await fp.open(url);
    const got = await readWhenReady<{ total: string | null; hits: ScholarHit[] }>(
      fp,
      "google-scholar /search",
      () => pageCall(fp.page, "open.scholarHits"),
    );
    return { url, ...got };
  },
});

export interface ScholarAuthor {
  user: string;
  name: string;
  affiliation: string | null;
  interests: string[];
  homepage: string | null;
  /** Citations, h-index, i10-index: all time and since the shown year. */
  stats: Array<{ name: string; all: number | null; since: number | null }>;
  /** Citations per year, from the bar chart. */
  byYear: Array<{ year: number; citations: number }>;
  papers: Array<{
    title: string;
    url: string | null;
    authors: string | null;
    venue: string | null;
    citedBy: number;
    year: number | null;
  }>;
}

export const scholarAuthor = defineFlow<
  { user: string; n?: number; sort?: "cited" | "date" },
  ScholarAuthor
>({
  site: "google-scholar",
  name: "author",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, { user, n = 100, sort = "cited" }) {
    const p = new URLSearchParams({ user, hl: "en", pagesize: String(Math.min(n, 100)) });
    if (sort === "date") p.set("sortby", "pubdate");
    await fp.open(`${SCHOLAR}/citations?${p}`);
    const got = await readWhenReady<Omit<ScholarAuthor, "user">>(
      fp,
      "google-scholar /authors",
      () => pageCall(fp.page, "open.scholarAuthor"),
    );
    return { user, ...got };
  },
});

/* ---------------- Indeed ---------------- */

export const INDEED = "https://www.indeed.com";

export interface IndeedSearchInput {
  q: string;
  /** "Austin, TX", "remote". */
  l?: string;
  /** Days back: 1, 3, 7, 14. */
  fromage?: number;
  sort?: "relevance" | "date";
  /** Offset, a multiple of 10. */
  start?: number;
}

export const indeedSearch = defineFlow<
  IndeedSearchInput,
  { url: string; count: string | null; jobs: unknown[]; meta: unknown }
>({
  site: "indeed",
  name: "search",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, { q, l, fromage, sort, start }) {
    const p = new URLSearchParams({ q });
    if (l) p.set("l", l);
    if (fromage) p.set("fromage", String(fromage));
    if (sort === "date") p.set("sort", "date");
    if (start) p.set("start", String(start));
    const url = `${INDEED}/jobs?${p}`;
    await fp.open(url);
    const got = await readWhenReady<{ count: string | null; jobs: unknown[]; meta: unknown }>(
      fp,
      "indeed /jobs",
      () => pageCall(fp.page, "open.indeedCards"),
    );
    return { url, ...got };
  },
});

export const indeedJob = defineFlow<{ jk: string }, { found: boolean; job: unknown }>({
  site: "indeed",
  name: "job",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, { jk }) {
    await fp.open(`${INDEED}/viewjob?jk=${encodeURIComponent(jk)}`);
    const got = await readWhenReady<{ found: boolean; job?: unknown }>(
      fp,
      "indeed /jobs/{jk}",
      () => pageCall(fp.page, "open.indeedJob"),
    );
    return { found: got.found, job: got.job ?? null };
  },
});

/* ---------------- Upwork ---------------- */

export const UPWORK = "https://www.upwork.com";

export interface UpworkSearchInput {
  q: string;
  page?: number;
  /** 10, 20 or 50. */
  perPage?: number;
  sort?: "relevance" | "recency";
}

export const upworkSearch = defineFlow<
  UpworkSearchInput,
  { url: string; jobs: unknown[]; paging: unknown }
>({
  site: "upwork",
  name: "search",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, { q, page = 1, perPage = 50, sort = "relevance" }) {
    const p = new URLSearchParams({ q, per_page: String(perPage) });
    if (page > 1) p.set("page", String(page));
    if (sort === "recency") p.set("sort", "recency");
    const url = `${UPWORK}/nx/search/jobs/?${p}`;
    await fp.open(url);
    const got = await readWhenReady<{ jobs: unknown[]; paging: unknown }>(fp, "upwork /jobs", () =>
      pageCall(fp.page, "open.upworkJobs"),
    );
    return { url, ...got };
  },
});

export const upworkJob = defineFlow<{ id: string }, { found: boolean; job: unknown }>({
  site: "upwork",
  name: "job",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, { id }) {
    await fp.open(`${UPWORK}/jobs/${id.startsWith("~") ? id : `~${id}`}`);
    const got = await readWhenReady<{ found: boolean; job?: unknown }>(
      fp,
      "upwork /jobs/{id}",
      () => pageCall(fp.page, "open.upworkJob"),
    );
    return { found: got.found, job: got.job ?? null };
  },
});
