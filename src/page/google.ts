/** Google Search and Maps (src/browser/flows/google-*.ts): results, Overview, places, reviews. */

type H = HTMLElement;
const h1Text = (): string | null =>
  [...document.querySelectorAll("h1")].map((e) => (e.textContent ?? "").trim()).find(Boolean) ||
  null;

// --- Maps: a place ---

/** A place's page, a list of places, Maps saying it found nothing, or null while it loads. */
export function place(): {
  kind: "place" | "list" | "none" | null;
  name: string | null;
  address: string | null;
  links: { label: string; href: string }[];
} {
  const h1 = h1Text();
  const addr = document.querySelector('[data-item-id="address"]');
  const address = addr
    ? (addr.getAttribute("aria-label") || addr.textContent || "")
        .replace(/^Address:\s*/, "")
        .trim() || null
    : null;
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/maps/place/"]')].map(
    (a) => ({ label: a.getAttribute("aria-label") || "", href: a.href }),
  );
  const feed = document.querySelector('[role="feed"]');
  const missed = /can't find|did not match any/i.test(document.body.innerText.slice(0, 4000));
  const kind =
    feed && links.length
      ? "list"
      : location.pathname.includes("/maps/place/") && h1
        ? "place"
        : missed
          ? "none"
          : null;
  return {
    kind,
    name: kind === "place" ? h1 : null,
    address: kind === "place" ? address : null,
    links,
  };
}

// --- Maps: reviews ---

/** Reviews not nested in another review. */
const reviewCards = (): Element[] =>
  [...document.querySelectorAll("[data-review-id]")].filter(
    (e) => !e.parentElement?.closest("[data-review-id]"),
  );

/** What the place page shows: its name, its tabs, a sign-in link. */
export function reviewsShown(): { name: string | null; tabs: string[]; signedOut: boolean } {
  return {
    name: h1Text(),
    tabs: [...document.querySelectorAll("[role=tab]")].map((e) => (e.textContent ?? "").trim()),
    signedOut: !!document.querySelector("a[href*='accounts.google.com/ServiceLogin']"),
  };
}

/** How many reviews show. */
export function reviewCount(): number {
  return reviewCards().length;
}

/** Scroll the reviews' list box to its end; the reviews shown. */
export function reviewsScroll(): number {
  let p = document.querySelector("[data-review-id]")?.parentElement ?? null;
  while (
    p &&
    !(p.scrollHeight > p.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(p).overflowY))
  )
    p = p.parentElement;
  if (p) p.scrollTop = p.scrollHeight;
  return reviewCards().length;
}

/** Press every folded review's "See more"; how many were pressed. */
export function reviewsMore(): number {
  const b = [
    ...document.querySelectorAll<H>(
      "[data-review-id] button[aria-label='See more'][aria-expanded='false']",
    ),
  ];
  for (const x of b) x.click();
  return b.length;
}

/** Each review: id, author, stars, words, age, the owner's reply. */
export function reviews(): {
  id: string;
  author: string;
  authorUrl: string | null;
  starsLabel: string | null;
  text: string;
  ago: string;
  reply: { text: string; ago: string } | null;
}[] {
  return reviewCards().map((e) => {
    const own = e.querySelector(".CDe7pd");
    const words = [...e.querySelectorAll<H>(".wiI7pd")].find((w) => !own?.contains(w));
    const name = e.querySelector(".d4r55");
    const link = e.querySelector("button[data-href*='/maps/contrib/']");
    const stars = e.querySelector("[role=img][aria-label*='star']");
    const score = e.querySelector(".fzvQIb");
    const ago = e.querySelector(".rsqaWe") || e.querySelector(".xRkPPb");
    const said = own?.querySelector<H>(".wiI7pd");
    return {
      id: e.getAttribute("data-review-id") || "",
      author: name?.textContent || e.getAttribute("aria-label") || "",
      authorUrl: link ? link.getAttribute("data-href") : null,
      starsLabel: stars ? stars.getAttribute("aria-label") : score ? score.textContent : null,
      text: words ? words.innerText : "",
      ago: ago?.textContent ?? "",
      reply: said
        ? { text: said.innerText, ago: own?.querySelector(".DZSIDd")?.textContent || "" }
        : null,
    };
  });
}

// --- Search ---

/** The AI Overview's box: the smallest ancestor of its heading with 200+ characters. */
function overviewRoot(): H | null {
  const heading = [...document.querySelectorAll<H>("h1,h2,h3,strong,span,div")].find(
    (e) => e.children.length === 0 && /^AI Overview$/.test((e.textContent ?? "").trim()),
  );
  let root: H | null = heading ?? null;
  while (root && root.innerText.length < 200) root = root.parentElement;
  return root;
}

/** The results page loaded ("results"), said none matched (`noMatch`, a regex source), or neither yet. */
export function landed(a: { noMatch: string; flags: string }): "results" | "none" | null {
  const text = document.body ? document.body.innerText : "";
  if (new RegExp(a.noMatch, a.flags).test(text)) return "none";
  return document.querySelector("#search, #rso") ? "results" : null;
}

/** Press "Show more" inside a folded Overview; whether there was one. */
export function unfoldOverview(): boolean {
  const root = overviewRoot();
  const more = root
    ? [...root.querySelectorAll<H>("[role=button], button")].find(
        (b) => b.innerText.trim() === "Show more" && b.getAttribute("aria-expanded") !== "true",
      )
    : undefined;
  more?.click();
  return Boolean(more);
}

/** The results page: the AI Overview with its sources, the results, the ads, the questions. */
export function serp(): {
  overview: { text: string; sources: { title: string; href: string }[] } | null;
  results: {
    title: string;
    href: string;
    site: string | null;
    shown: string | null;
    snippet: string | null;
    date: string | null;
  }[];
  ads: { title: string; href: string; shown: string | null }[];
  questions: string[];
} {
  const clean = (s: string | null | undefined) =>
    (s || "")
      .replace(/[ \t ]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  let root = overviewRoot();
  while (
    root?.parentElement &&
    root.parentElement.innerText.length <= root.innerText.length * 1.05 &&
    !root.parentElement.querySelector("a h3")
  )
    root = root.parentElement;
  let overview: { text: string; sources: { title: string; href: string }[] } | null = null;
  if (root) {
    const CARD = /(\.?\s*Opens in new tab\.?|, Video, watch on YouTube)$/;
    const cards = [...root.querySelectorAll("a[aria-label]")].filter((a) =>
      CARD.test(a.getAttribute("aria-label") ?? ""),
    );
    const seen = new Set<string>();
    const sources: { title: string; href: string }[] = [];
    for (const a of cards) {
      const title = (a.getAttribute("aria-label") ?? "").replace(CARD, "").trim();
      const href = a.getAttribute("href") || "";
      // Google's own help ("Learn more about AI Mode") is not a source
      const own = /^https?:\/\/[^/]*google\./.test(href) && !/\/(goto|url)\?/.test(href);
      if (!title || own || seen.has(title)) continue;
      seen.add(title);
      sources.push({ title, href });
    }
    const copy = root.cloneNode(true) as H;
    copy.style.cssText = "position:absolute;left:-99999px;top:0;width:700px";
    for (const a of copy.querySelectorAll("a[aria-label]")) {
      if (CARD.test(a.getAttribute("aria-label") ?? "")) (a.closest("li") || a).remove();
      else a.remove(); // a citation chip: the site's name
    }
    // an entity link inside the answer ("Frontal AI") keeps its words
    for (const e of copy.querySelectorAll("[role=button], button, svg, img, style, script"))
      e.remove();
    document.body.appendChild(copy);
    const lines = copy.innerText
      .split("\n")
      .map((l) => l.trim())
      .filter(
        (l) =>
          l &&
          !/^(AI Overview|Show (all|more|less)|About this response|·|\+\d+|AI responses may include mistakes\.?.*)$/.test(
            l,
          ),
      );
    copy.remove();
    overview = { text: clean(lines.join("\n")), sources };
  }
  const results: {
    title: string;
    href: string;
    site: string | null;
    shown: string | null;
    snippet: string | null;
    date: string | null;
  }[] = [];
  const hrefs = new Set<string>();
  for (const h of document.querySelectorAll<H>("#rso a h3, #search a h3")) {
    if (root?.contains(h)) continue;
    const a = h.closest("a");
    const href = a?.getAttribute("href");
    if (!a || !href || hrefs.has(href)) continue;
    hrefs.add(href);
    const box = (h.closest<H>("[data-hveid]") || a.parentElement) as H;
    const title = clean(h.innerText);
    const cite = box.querySelector<H>("cite");
    const lead = box.querySelector<H>("[data-sncf='1'], .VwiC3b");
    let snippet: string | null = lead ? lead.innerText : null;
    if (!snippet) {
      const blocks = [...box.querySelectorAll<H>("div, span")].filter(
        (e) => !e.querySelector("div") && !e.closest("a"),
      );
      snippet =
        blocks
          .map((e) => e.innerText)
          .filter((t) => t && !t.includes(title))
          .sort((x, y) => y.length - x.length)[0] || null;
    }
    const dated = snippet?.match(
      /^([A-Z][a-z]{2} \d{1,2}, \d{4}|\d+ (?:hours?|days?|weeks?) ago) — /,
    );
    const site = box.querySelector<H>(".VuuXrf");
    results.push({
      title,
      href,
      site: clean(site?.innerText) || null,
      shown: cite ? clean(cite.innerText) : null,
      snippet: snippet
        ? clean(dated ? snippet.slice(dated[0].length) : snippet).replace(/\s*Read more$/, "")
        : null,
      date: dated?.[1] ?? null,
    });
  }
  const ads = [...document.querySelectorAll<H>("[data-text-ad]")].map((ad) => {
    const a = ad.querySelector("a[data-pcu], a[href]");
    const pcu = a?.getAttribute("data-pcu");
    return {
      title: clean((ad.querySelector<H>("[role=heading]") || ad).innerText.split("\n")[0]),
      href: pcu ? (pcu.split(",")[0] ?? "") : a?.getAttribute("href") || "",
      shown: clean(ad.querySelector<H>("cite")?.innerText) || null,
    };
  });
  const questions = [
    ...new Set(
      [...document.querySelectorAll("[data-q]")].map((e) => clean(e.getAttribute("data-q"))),
    ),
  ].filter(Boolean);
  return { overview, results, ads, questions };
}
