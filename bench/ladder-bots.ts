/**
 * Fetch-ladder bench on pages behind bot walls (WA-1521). The page list and the pass test are
 * sharp-search's tests/bots.py (github.com/Belluxx/sharp-search, MIT): a page passes when its
 * visible text holds a phrase from the page's own content.
 *
 *   tsx bench/ladder-bots.ts run <out.json>     every rung below render on every page, bodies kept
 *   tsx bench/ladder-bots.ts score <out.json>   per rung, then the ladder as `climb` walks it
 *
 * Render and exit are not run: the score is what passes before a browser, and how many pages
 * still need one. Scores move with the IP and the day.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { htmlText } from "../src/reach/html.js";
import {
  blockOf,
  climb,
  type Got,
  HostGap,
  NoPage,
  type Rungs,
  realRungs,
} from "../src/reach/ladder.js";

const SITES: Record<string, [string, string][]> = {
  Cloudflare: [
    [
      "https://stackoverflow.com/questions/11227809/why-is-processing-a-sorted-array-faster-than-processing-an-unsorted-array",
      "branch prediction",
    ],
    ["https://www.npmjs.com/package/react", "JavaScript library"],
    ["https://www.glassdoor.com/Overview/Working-at-Google-EI_IE9079.11,17.htm", "Google"],
    ["https://www.crunchbase.com/organization/anthropic", "Anthropic"],
    ["https://www.economist.com/the-world-in-brief", "world in brief"],
    [
      "https://www.scrapingcourse.com/cloudflare-challenge",
      "You bypassed the Cloudflare challenge",
    ],
    ["https://www.indeed.com/jobs?q=python+developer", "Python Developer"],
    ["https://medium.com/tag/programming", "Programming"],
    ["https://genius.com/Queen-bohemian-rhapsody-lyrics", "Galileo"],
    ["https://www.coinbase.com/price/bitcoin", "About Bitcoin"],
    ["https://www.trovaprezzi.it/prezzo_ferramenta_scheda_caldaia_baxi.aspx", "Baxi"],
    ["https://www.idealista.it/", "appartamenti"],
    ["https://www.researchgate.net/topic/Machine-Learning", "Machine Learning"],
    ["https://www.quora.com/What-is-Python", "programming language"],
    ["https://www.mediaworld.it/", "Elettrodomestici"],
    ["https://www.manomano.it/", "fai da te"],
  ],
  Akamai: [
    ["https://www.nike.com/w/mens-shoes-nik1zy7ok", "Sneakers"],
    ["https://www.adidas.com/us/men-shoes", "Shoes"],
    ["https://www.homedepot.com/b/Tools-Power-Tools/N-5yc1vZc298", "Power Tools"],
    ["https://www.ebay.com/sch/i.html?_nkw=lego", "LEGO"],
    ["https://www.delta.com/us/en/flight-deals/overview", "Flight Deals"],
    ["https://www.washingtonpost.com/technology/", "Technology"],
    [
      "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000320193&type=10-K",
      "Apple Inc",
    ],
    ["https://www.idealo.it/", "Confronta"],
  ],
  DataDome: [
    ["https://www.leboncoin.fr/recherche?text=velo", "Annonces"],
    ["https://www.nytimes.com/section/technology", "Technology"],
    ["https://www.thefork.com/restaurants/paris-c415144", "restaurant"],
    ["https://www.etsy.com/search?q=ceramic+mug", "mug"],
    ["https://www.tripadvisor.com/Tourism-g187791-Rome_Lazio-Vacations.html", "Rome"],
    ["https://www.yelp.com/search?find_desc=pizza&find_loc=New+York%2C+NY", "Pizza"],
    ["https://www.reuters.com/technology/", "Technology"],
    ["https://www.g2.com/products/slack/reviews", "Slack"],
    ["https://www.subito.it/annunci-italia/vendita/usato/?q=caldaia", "annunci"],
    ["https://www.leroymerlin.it/", "Giardino"],
    ["https://www.immobiliare.it/vendita-case/roma/", "Roma"],
  ],
  PerimeterX: [
    ["https://www.zillow.com/seattle-wa/", "Homes For Sale"],
    ["https://www.walmart.com/search?q=lego", "LEGO"],
    ["https://www.fiverr.com/search/gigs?query=logo+design", "logo design"],
    ["https://www.bloomberg.com/quote/AAPL:US", "Apple"],
    ["https://seekingalpha.com/symbol/AAPL", "Apple"],
    ["https://www.skyscanner.net/flights-to/rome/cheap-flights-to-rome.html", "Flights to Rome"],
  ],
  Kasada: [
    ["https://arcteryx.com/us/en/c/mens/shell-jackets", "Jacket"],
    ["https://www.realestate.com.au/buy/in-sydney,+nsw+2000/list-1", "Sydney"],
    ["https://www.chewy.com/b/dog-food-332", "Dog Food"],
  ],
  "AWS WAF": [
    ["https://www.imdb.com/title/tt0111161/", "Shawshank"],
    ["https://www.trustpilot.com/review/www.amazon.com", "TrustScore"],
    ["https://www.redfin.com/city/16163/WA/Seattle", "Seattle"],
  ],
  Imperva: [
    ["https://www.pokemoncenter.com/category/plush", "Plush"],
    ["https://www.coles.com.au/browse/fruit-vegetables", "Fruit"],
  ],
  Anubis: [
    ["https://lore.kernel.org/lkml/", "PATCH"],
    ["https://sourceware.org/bugzilla/describecomponents.cgi?product=glibc", "libc"],
    ["https://trac.ffmpeg.org/wiki/Encode/H.264", "libx264"],
  ],
  Fastly: [["https://www.jstor.org/subject/computerscience", "Computer Science"]],
  "In-house": [
    ["https://www.reddit.com/r/programming/", "/r/programming/comments/"],
    ["https://www.linkedin.com/company/microsoft", "followers"],
    ["https://www.amazon.com/s?k=mechanical+keyboard", "results for"],
    ["https://www.amazon.it/s?k=scheda+caldaia+baxi", "Baxi"],
    ["https://www.google.com/search?q=wikipedia", "wikipedia.org"],
    ["https://www.bing.com/search?q=wikipedia", "wikipedia.org"],
    ["https://duckduckgo.com/html/?q=wikipedia", "wikipedia.org"],
    ["https://www.expedia.com/Rome-Hotels.d179899.Travel-Guide-Hotels", "Rome"],
  ],
};

/** Hosts our signed-in accounts share an IP with: only the rungs they already meet (plain, impersonate). */
const QUIET = new Set(["www.linkedin.com", "www.google.com"]);
const RUNGS = ["plain", "impersonate", "solve", "preview"] as const;
type RungName = (typeof RUNGS)[number];
const AT_ONCE = 4;

interface Shot {
  got: Got | null;
  error?: string;
  ms: number;
}
interface Row {
  system: string;
  url: string;
  phrase: string;
  rungs: Partial<Record<RungName, Shot>>;
}

const passes = (got: Got | null | undefined, phrase: string) => {
  if (!got) return false;
  // sharp-search keeps raw text for non-HTML; a phrase in a link (reddit) counts there too
  const text = /html/i.test(got.type ?? "html") ? htmlText(got.html).text : got.html;
  return text.toLowerCase().includes(phrase.toLowerCase()) || got.html.includes(phrase);
};

/** The page `climb` hands `solve`: plain's when plain was a shell or a script check (impersonate is skipped), else impersonate's. */
const solveInput = (row: Row): Got | null => {
  const plain = row.rungs.plain?.got;
  const b = plain ? blockOf(plain) : null;
  return b === "shell" || b === "sparse" ? (plain ?? null) : (row.rungs.impersonate?.got ?? null);
};

async function run(out: string) {
  const live = realRungs({});
  const rows: Row[] = Object.entries(SITES).flatMap(([system, list]) =>
    list.map(([url, phrase]) => ({ system, url, phrase, rungs: {} })),
  );
  const shoot = async (
    rung: (u: string, b: Got | null) => Promise<Got>,
    url: string,
    before: Got | null,
  ): Promise<Shot> => {
    const t0 = Date.now();
    try {
      return { got: await rung(url, before), ms: Date.now() - t0 };
    } catch (e) {
      return {
        got: null,
        error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
        ms: Date.now() - t0,
      };
    }
  };
  let next = 0;
  const gap = new HostGap();
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++] as Row;
      const host = new URL(row.url).host;
      for (const name of RUNGS) {
        if (QUIET.has(host) && (name === "solve" || name === "preview")) continue;
        const rung = live[name];
        if (!rung) continue;
        await gap.wait(host);
        row.rungs[name] = await shoot(rung, row.url, name === "solve" ? solveInput(row) : null);
      }
      const mark = RUNGS.map((n) =>
        row.rungs[n] ? (passes(row.rungs[n]?.got, row.phrase) ? "✓" : "✗") : "·",
      ).join("");
      console.log(`${mark}  ${row.system.padEnd(11)} ${host}`);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  writeFileSync(out, JSON.stringify(rows, null, 1));
}

/** The climb over stored pages: each rung answers what it got in the run. */
async function replay(row: Row, keep: (t: RungName) => boolean) {
  const answer = (name: RungName) => async () => {
    const shot = row.rungs[name];
    if (shot?.error?.startsWith("NoPage")) throw new NoPage("unsolved", shot.error);
    if (!shot?.got)
      throw Object.assign(new Error(shot?.error ?? "not run"), { code: "ECONNRESET" });
    return shot.got;
  };
  const rungs: Rungs = { plain: answer("plain"), impersonate: answer("impersonate") };
  if (keep("solve") && row.rungs.solve) rungs.solve = answer("solve");
  if (keep("preview") && row.rungs.preview) rungs.preview = answer("preview");
  return climb(row.url, {}, rungs, { gap: new HostGap(0) });
}

async function score(file: string) {
  const rows: Row[] = JSON.parse(readFileSync(file, "utf8"));
  console.log(`${rows.length} pages\n\nper rung (passes / ran):`);
  for (const name of RUNGS) {
    const ran = rows.filter((r) => r.rungs[name]);
    const ok = ran.filter((r) => passes(r.rungs[name]?.got, r.phrase));
    const ms = ran.reduce((a, r) => a + (r.rungs[name]?.ms ?? 0), 0) / Math.max(1, ran.length);
    console.log(`  ${name.padEnd(12)} ${ok.length}/${ran.length}  avg ${Math.round(ms)} ms`);
  }
  const variants: [string, (t: RungName) => boolean][] = [
    ["old: plain, impersonate", () => false],
    ["+ solve", (t) => t === "solve"],
    ["+ preview", (t) => t === "preview"],
    ["+ solve + preview", () => true],
  ];
  console.log(
    "\nladder before render (passes; still to a browser; passes the ladder called blocked; blocked pages it took):",
  );
  for (const [label, keep] of variants) {
    let pass = 0;
    let browser = 0;
    let falseBlock = 0;
    let falseOk = 0;
    const misses: string[] = [];
    for (const row of rows) {
      const f = await replay(row, keep);
      const ok = passes(
        { finalUrl: f.finalUrl, status: f.status, type: f.type, html: f.html },
        row.phrase,
      );
      if (ok) pass++;
      else misses.push(`${row.system}/${new URL(row.url).host}:${f.tier}:${f.block ?? "ok"}`);
      if (f.block) browser++;
      if (f.block && ok) falseBlock++;
      if (!f.block && !ok) falseOk++;
    }
    console.log(
      `  ${label.padEnd(26)} ${pass}/${rows.length}  browser ${browser}  ok-but-blocked ${falseBlock}  taken-but-wrong ${falseOk}`,
    );
    if (label.startsWith("+ solve + preview")) console.log(`    misses: ${misses.join("  ")}`);
  }
  console.log("\nsolve and preview, page by page (where they ran):");
  for (const row of rows) {
    const s = row.rungs.solve;
    const p = row.rungs.preview;
    const tag = (shot: Shot | undefined) =>
      !shot
        ? "-"
        : shot.error
          ? `err(${shot.error.slice(0, 40)})`
          : `${shot.got?.status} ${passes(shot.got, row.phrase) ? "PASS" : "fail"} ${blockOf(shot.got as Got) ?? "ok"} ${htmlText(shot.got?.html ?? "").text.length}ch`;
    console.log(
      `  ${new URL(row.url).host.padEnd(24)} solve ${tag(s).padEnd(40)} preview ${tag(p)}`,
    );
  }
}

const [cmd, file] = process.argv.slice(2);
if (cmd === "run" && file) await run(file);
else if (cmd === "score" && file) await score(file);
else console.error("usage: tsx bench/ladder-bots.ts run|score <file.json>");
