/** Open pages (src/browser/flows/open-pages.ts): Scholar, Indeed, Upwork read signed out. */

type H = HTMLElement;
const clean = (s: string | null | undefined): string => (s || "").replace(/\s+/g, " ").trim();
const num = (s: string | null | undefined): number | null => {
  const v = clean(s).replace(/\D/g, "");
  return v ? Number(v) : null;
};
const plainJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null));

/** Scholar results: the total line and each hit; null while the page loads. */
export function scholarHits(): {
  total: string | null;
  hits: {
    cid: string | null;
    title: string;
    url: string | null;
    kind: string | null;
    byline: string;
    authors: { name: string; user: string | null }[];
    year: number | null;
    snippet: string | null;
    citedBy: number;
    citesId: string | null;
    versions: number | null;
    pdf: string | null;
  }[];
} | null {
  const cards = [...document.querySelectorAll(".gs_r.gs_or.gs_scl")];
  const total = document.querySelector("#gs_ab_md .gs_ab_mdw")?.textContent?.trim() || null;
  if (!cards.length && !/did not match any articles/i.test(document.body?.innerText || ""))
    return null;
  const hits = cards.map((el) => {
    const a = el.querySelector<HTMLAnchorElement>(".gs_rt a");
    const byline = clean(el.querySelector(".gs_a")?.textContent);
    const authorsPart = byline.split(" - ")[0] || "";
    const linked = new Map(
      [...el.querySelectorAll<HTMLAnchorElement>(".gs_a a[href*='user=']")].map((x) => [
        clean(x.textContent),
        new URL(x.href).searchParams.get("user"),
      ]),
    );
    const authors = authorsPart
      .split(",")
      .map((n) => clean(n).replace(/…$/, ""))
      .filter(Boolean)
      .map((name) => ({ name, user: linked.get(name) || null }));
    const cited = el.querySelector<HTMLAnchorElement>(".gs_fl a[href*='cites=']");
    const ver = [...el.querySelectorAll(".gs_fl a[href*='cluster=']")]
      .map((x) => clean(x.textContent))
      .find((t) => /versions?/i.test(t));
    const year = byline.match(/\b(19|20)\d{2}\b/g);
    return {
      cid: el.getAttribute("data-cid"),
      title: clean(
        (el.querySelector(".gs_rt a") || el.querySelector(".gs_rt"))?.textContent,
      ).replace(/^\[[A-Z]+\]\s*/, ""),
      url: a?.href || null,
      kind:
        clean(
          el.querySelector(".gs_rt .gs_ctc, .gs_rt .gs_ctu, .gs_rt .gs_ct1")?.textContent,
        ).replace(/[[\]]/g, "") || null,
      byline,
      authors,
      year: year ? Number(year[year.length - 1]) : null,
      snippet: clean(el.querySelector(".gs_rs")?.textContent) || null,
      citedBy: cited ? Number(clean(cited.textContent).replace(/\D/g, "")) || 0 : 0,
      citesId: cited ? new URL(cited.href).searchParams.get("cites") : null,
      versions: ver ? Number(ver.replace(/\D/g, "")) || null : null,
      pdf: el.querySelector<HTMLAnchorElement>(".gs_or_ggsm a")?.href || null,
    };
  });
  return { total, hits };
}

/** A Scholar author's profile: name, affiliation, interests, stats, citations by year, papers. */
export function scholarAuthor(): {
  name: string;
  affiliation: string | null;
  interests: string[];
  homepage: string | null;
  stats: { name: string; all: number | null; since: number | null }[];
  byYear: { year: number; citations: number }[];
  papers: {
    title: string;
    url: string | null;
    authors: string | null;
    venue: string | null;
    citedBy: number;
    year: number | null;
  }[];
} | null {
  const name = document.querySelector("#gsc_prf_in")?.textContent?.trim();
  if (!name) return null;
  const years = [...document.querySelectorAll(".gsc_md_hist_b .gsc_g_t")].map((e) =>
    Number(clean(e.textContent)),
  );
  const bars = [...document.querySelectorAll(".gsc_md_hist_b .gsc_g_a")];
  return {
    name,
    affiliation: clean(document.querySelector(".gsc_prf_il")?.textContent) || null,
    interests: [...document.querySelectorAll("#gsc_prf_int a")].map((a) => clean(a.textContent)),
    homepage: document.querySelector<HTMLAnchorElement>("#gsc_prf_ivh a")?.href || null,
    stats: [...document.querySelectorAll("#gsc_rsb_st tbody tr")].map((tr) => {
      const td = tr.querySelectorAll("td");
      return {
        name: clean(td[0]?.textContent),
        all: num(td[1]?.textContent),
        since: num(td[2]?.textContent),
      };
    }),
    // a bar's z-index counts back from the last year
    byYear: bars
      .map((b) => {
        const z = Number(getComputedStyle(b).zIndex) || 0;
        return { year: years[years.length - z] ?? null, citations: num(b.textContent) ?? 0 };
      })
      .filter((y): y is { year: number; citations: number } => !!y.year),
    papers: [...document.querySelectorAll("tr.gsc_a_tr")].map((tr) => {
      const grey = tr.querySelectorAll(".gs_gray");
      return {
        title: clean(tr.querySelector(".gsc_a_at")?.textContent),
        url: tr.querySelector<HTMLAnchorElement>(".gsc_a_at")?.href || null,
        authors: clean(grey[0]?.textContent) || null,
        venue: clean(grey[1]?.textContent) || null,
        citedBy: num(tr.querySelector(".gsc_a_c a")?.textContent) ?? 0,
        year: num(tr.querySelector(".gsc_a_y span")?.textContent),
      };
    }),
  };
}

type Globals = Record<string, unknown> & {
  mosaic?: { providerData?: Record<string, { metaData?: Record<string, unknown> } | undefined> };
  _initialData?: { viewJobClientSideModel?: Record<string, unknown> };
};
const win = () => window as unknown as Globals;

/**
 * Indeed's job cards from the page's own `window.mosaic` model; 0 jobs on its empty page; null
 * while it loads.
 * @main
 */
export function indeedCards(): { count: string | null; jobs: unknown[]; meta: unknown } | null {
  const m = win().mosaic?.providerData?.["mosaic-provider-jobcards"]?.metaData
    ?.mosaicProviderJobCardsModel as Record<string, unknown> | undefined;
  if (!m)
    return document.querySelector(
      '[data-testid="noResultsMessage"], [data-testid="empty-serp-result"]',
    )
      ? { count: "0", jobs: [], meta: null }
      : null;
  const { results, tierSummaries, pageNumber, searchTimestamp, what, where, radius, radiusUnit } =
    m;
  return {
    // the count pane is gone (11-10); the title still says "Now Hiring: 900 … Jobs in …"
    count:
      document
        .querySelector(
          '[data-testid="jobsearch-JobCountAndSortPane-jobCount"], .jobsearch-JobCountAndSortPane-jobCount',
        )
        ?.textContent?.trim() ||
      document.title.match(/([\d,]+\+?) .*jobs/i)?.[1] ||
      null,
    jobs: plainJson(results || []) as unknown[],
    meta: plainJson({
      tierSummaries,
      pageNumber,
      searchTimestamp,
      what,
      where,
      radius,
      radiusUnit,
    }),
  };
}

/**
 * One Indeed job from `window._initialData`, its HTML and tooling keys left out.
 * @main
 */
export function indeedJob(): { found: boolean; job: unknown } | null {
  const m = win()._initialData?.viewJobClientSideModel;
  if (!m) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(m)) {
    if (/HTML$|^cssReset|Proctor|^i18n|^deploymentGroup/.test(k)) continue;
    out[k] = v;
  }
  return { found: true, job: plainJson(out) };
}

/** Upwork's Vuex store, off its Nuxt app. */
const upwork = (): Record<string, unknown> | undefined =>
  (
    document.getElementById("__nuxt") as
      | (H & {
          __vue_app__?: { $nuxt?: { payload?: { vuex?: Record<string, unknown> } } };
        })
      | null
  )?.__vue_app__?.$nuxt?.payload?.vuex;

/**
 * Upwork search: the jobs (titles and descriptions without highlight spans) and paging.
 * @main
 */
export function upworkJobs(): { jobs: unknown[]; paging: unknown } | null {
  const s = upwork()?.jobsSearch as
    | { status?: string; jobs?: unknown; paging?: unknown }
    | undefined;
  if (!s || s.status === "loading" || !Array.isArray(s.jobs)) return null;
  const plain = (v: unknown) => (typeof v === "string" ? v.replace(/<\/?span[^>]*>/g, "") : v);
  const jobs = (plainJson(s.jobs) as Record<string, unknown>[]).map((j) => ({
    ...j,
    title: plain(j.title),
    description: plain(j.description),
  }));
  return { jobs, paging: plainJson(s.paging ?? null) };
}

/**
 * One Upwork job from the store, its session keys left out; found false with Upwork's error.
 * @main
 */
export function upworkJob(): { found: boolean; job?: unknown; error?: unknown } | null {
  const d = upwork()?.jobDetails as
    | (Record<string, unknown> & { errorResponse?: unknown; job?: { uid?: unknown } })
    | undefined;
  if (!d) return null;
  if (d.errorResponse && !d.job?.uid) return { found: false, error: plainJson(d.errorResponse) };
  if (!d.job?.uid) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (
      /^(cache|currentUserInfo|paths|ff|qt|auth|experiments|prefillWith|aiInterview|hireMeNow|acceptTerms|upworkNow|videoInterview|isAIInterview|submitProposalGate|bonusConnects|hasAcceptedFreelancerTerms|proposalPermissions)/.test(
        k,
      )
    )
      continue;
    out[k] = v;
  }
  return { found: true, job: plainJson(out) };
}
