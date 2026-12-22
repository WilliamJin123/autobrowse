/**
 * Research and lead lists: `read` and `search` (the open web, lean enough
 * for an agent to call per lead), `maps` (Google Maps listings), `people`
 * (LinkedIn), `doctor` (what answers now). Exa's keys come from the vault
 * (`creds key`), then the env names; other keys from the environment, then the
 * env store. A backend without one is skipped. `search --account exa@label` runs
 * on that key alone.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Command } from "commander";
import type { EnvStore } from "credvault";
import { SITE_LOGINS } from "../auth/sites.js";
import { type Egress, egressOf } from "../browser/egress.js";
import { FILM_NEEDS, missingNeeds } from "../browser/film.js";
import type { Person, Profile } from "../browser/flows/linkedin-reach.js";
import { envSource, ringCount, type SpentKeys } from "../reach/key-ring.js";
import { type KeysDep, keyCall, reachEnv } from "../reach/key-source.js";
import { writeLeads } from "../reach/linkedin-leads.js";
import {
  csvRows,
  ensureKitServer,
  ensureMapsServer,
  MAPS_KIT_BASE,
  mapsReady,
  mapsScrape,
  mergeMaps,
  stopKitServer,
  stopMapsServer,
} from "../reach/maps.js";
import { READ_ORDER, readPage, SEARCH_ORDER, search } from "../reach/web.js";
import { checkSite } from "../sites/index.js";
import { refusedLine } from "../sites/refused.js";
import { bold, columns, dim, good, warn } from "../style.js";
import type { LocalBackend } from "./backend.js";
import { checkRow } from "./cli-site.js";

/** A probe that fails for want of any leg: the site was never set up. */
const NEVER_CONNECTED = /not recorded|^waiting on|probe has no api leg/;

const order = (via: string | undefined) => via?.split(",").map((v) => v.trim());

export function registerReachCommands(
  program: Command,
  store: () => EnvStore,
  local: LocalBackend,
  spent: SpentKeys,
  profilesDir: string,
  keys?: KeysDep,
  /** The machine's egress, hot sites and day counters included (`services-browser` egressFor). */
  egress?: () => Egress,
): void {
  const env = reachEnv(store);
  const source = keys?.source ?? envSource(env);
  /** Which profiles leave through which exit (`browser/egress`), or the config error. */
  const egressLine = () => {
    try {
      const lines = (
        egress?.() ??
        egressOf((n) => process.env[n], {
          signsIn: (site) => SITE_LOGINS.some((l) => l.site === site),
        })
      ).describe();
      return lines.length
        ? lines.join(" · ")
        : dim("direct (every profile on this machine's line)");
    } catch (err) {
      return warn((err as Error).message);
    }
  };
  program
    .command("doctor")
    .description(
      "What answers now: search keys, the Maps scraper, browser exits, one live call per site, sign-ins, this machine's browsers, and what filming needs; exits 1 on any issue",
    )
    .option("--json", "{ checks, sessions, browsers, issues[] }")
    .action(async (o: { json?: boolean }) => {
      const issues: Array<{ kind: string; name: string; why: string }> = [];
      const has = async (n: string) => ((await env(n)) ? good("ready") : dim(`no ${n}`));
      // Live keys of those held: `exa 2/3` has one out of credit until the 1st.
      const exaRing = async () => {
        const { live, held } = await ringCount("EXA", source, spent);
        const text = `${live}/${held}`;
        return !held ? dim("no EXA_API_KEY") : live === held ? good(text) : warn(text);
      };
      const maps = await mapsReady();
      const rows = [
        [bold("read"), `jina (${(await env("JINA_API_KEY")) ? "keyed" : "free tier"}), then fetch`],
        [
          bold("search"),
          `exa ${await exaRing()} · brave ${await has("BRAVE_API_KEY")} · duckduckgo ${good("ready")}`,
        ],
        [bold("maps"), maps.startsWith("kit ok") ? good(maps) : warn(maps)],
        [bold("egress"), egressLine()],
      ];
      const sites = local().backend.sites;
      const checks = sites
        ? await Promise.all((await sites.list()).map((r) => checkSite(sites, r)))
        : [];
      for (const c of checks) {
        rows.push([bold("site"), ...checkRow(c)]);
        // Never connected (no leg at all) is not an issue; a lost token shows as `refused`.
        if (!c.ok && c.why !== "no probe" && !NEVER_CONNECTED.test(c.why ?? ""))
          issues.push({ kind: "site", name: c.site, why: c.why ?? "check failed" });
      }
      for (const r of (await sites?.refused?.()) ?? [])
        issues.push({ kind: "token", name: r.site, why: refusedLine(r) });
      // A profile used in the last two weeks, seen signed in before, now signed out (U18).
      const { sessionStatuses } = await import("../auth/session-status.js");
      const sessions = sessionStatuses(
        profilesDir,
        (s) => SITE_LOGINS.find((l) => l.site === s)?.home,
      );
      const recent = new Date(Date.now() - 14 * 86_400_000).toISOString();
      const lost = sessions.filter(
        (x) => x.state === "signed_out" && x.lastSignedIn && (x.touched ?? "") >= recent,
      );
      rows.push([
        bold("sign-ins"),
        `${sessions.filter((x) => x.state === "signed_in").length} signed in · ${sessions.filter((x) => x.state === "signed_out").length} signed out${lost.length ? ` · ${warn(`lost: ${lost.map((x) => x.profile).join(" ")}`)}` : ""}`,
      ]);
      for (const x of lost)
        issues.push({
          kind: "sign-in",
          name: x.profile,
          why: "signed out (`autobrowse auth status`)",
        });
      const { browsersNow, warnings } = await import("../browser/browsers.js");
      const v = await browsersNow(profilesDir);
      rows.push([
        bold("browsers"),
        `${v.browsers.length} open, ${v.totalMb} MB · ${v.explorers.length} explore (${v.explorers.filter((e) => e.held).length} held)`,
      ]);
      for (const w of warnings(v)) {
        rows.push([bold("browsers"), warn(w)]);
        issues.push({ kind: "browsers", name: "browsers", why: w });
      }
      // What `film` and AUTOBROWSE_FILM run: each tool, or how to get it.
      const missing = missingNeeds(FILM_NEEDS.map((n) => n.bin));
      rows.push([
        bold("film"),
        FILM_NEEDS.map(
          (n) =>
            `${n.bin} ${missing.some((m) => m.startsWith(`${n.bin} `)) ? warn(n.install) : good("ready")}`,
        ).join(" · "),
      ]);
      if (issues.length) process.exitCode = 1;
      if (o.json)
        return console.log(
          JSON.stringify(
            {
              checks,
              sessions,
              browsers: { open: v.browsers.length, mb: v.totalMb, explorers: v.explorers.length },
              issues,
            },
            null,
            2,
          ),
        );
      for (const line of columns(rows)) console.log(line);
      if (issues.length) console.log(warn(`${issues.length} issue(s)`));
    });
  program
    .command("read <url>")
    .description(`One page as plain text; backends in order: ${READ_ORDER.join(", ")}`)
    .option("--max <chars>", "cut the text here", "20000")
    .option("--via <backends>", "backends to try, in order (comma list)")
    .option("--json", "the page as JSON")
    .action(async (url: string, o: { max: string; via?: string; json?: boolean }) => {
      const via = order(o.via);
      const p = await readPage(
        url,
        { env },
        { max: Number(o.max) || 20_000, ...(via ? { order: via } : {}) },
      );
      if (o.json) return console.log(JSON.stringify(p));
      console.log(`# ${p.title ?? p.url}\n${p.url} (via ${p.via})\n\n${p.text}`);
      if (p.cut) console.log(`\n[${p.cut} more characters: --max]`);
    });
  program
    .command("search <query...>")
    .description(`Web search; backends in order: ${SEARCH_ORDER.join(", ")}`)
    .option("-n <count>", "how many results", "10")
    .option("--via <backends>", "backends to try, in order (comma list)")
    .option(
      "--account <vendor@label>",
      "run on this key only (exa@label); no other backend answers",
    )
    .option("--json", "the results as JSON")
    .action(
      async (words: string[], o: { n: string; via?: string; account?: string; json?: boolean }) => {
        const via = order(o.via);
        const r = await search(
          words.join(" "),
          {
            env,
            spent,
            ...(keys
              ? {
                  keys: keys.source,
                  call: keyCall(keys, {
                    by: "search",
                    reason: "autobrowse search",
                    ...(o.account ? { account: o.account } : {}),
                  }),
                }
              : {}),
          },
          { n: Number(o.n) || 10, ...(via ? { order: via } : {}) },
        );
        if (o.json) return console.log(JSON.stringify(r));
        console.log(`via ${r.via}`);
        r.hits.forEach((h, i) => {
          console.log(`${i + 1}. ${h.title}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ""}`);
        });
      },
    );
  program
    .command("maps <searches...>")
    .description(
      "Google Maps listings as a lead CSV: the Maps kit (emails, socials) merged with the current Maps scraper (owner, in Docker); one search per argument",
    )
    .option("--depth <n>", "how far down each results list; 1 is about 20 places", "1")
    .option("--no-email", "skip visiting each website for emails and socials (faster)")
    .option("--no-owner", "the kit alone: no Docker, no owner field (about 20 s, not minutes)")
    .option("--max-minutes <n>", "a job gives up after this long", "20")
    .option("--out <file>", "where the CSV goes")
    .option("--keep", "leave the engines running afterwards")
    .action(
      async (
        searches: string[],
        o: {
          depth: string;
          email: boolean;
          owner: boolean;
          maxMinutes: string;
          out?: string;
          keep?: boolean;
        },
      ) => {
        const root = join(homedir(), ".autobrowse");
        const kitDir = join(root, "maps-kit");
        const ownerDir = join(root, "maps");
        mkdirSync(kitDir, { recursive: true });
        mkdirSync(ownerDir, { recursive: true });
        const job = {
          keywords: searches,
          depth: Number(o.depth) || 1,
          maxMinutes: Number(o.maxMinutes) || 20,
        };
        const say = (who: string) => (s: string) => console.error(`maps ${who}: ${s}`);
        let kitStarted = false;
        let ownerStarted = false;
        try {
          const kit = (async () => {
            kitStarted = await ensureKitServer(kitDir);
            return mapsScrape(
              { ...job, email: o.email, socials: o.email },
              { base: MAPS_KIT_BASE, onStatus: say("kit") },
            );
          })();
          // The owner comes off the place page: no email crawl, the slow half of that engine.
          const owner = o.owner
            ? (async () => {
                ownerStarted = await ensureMapsServer(ownerDir);
                return mapsScrape({ ...job, email: false }, { onStatus: say("owner") });
              })()
            : Promise.reject(new Error("skipped (--no-owner)"));
          const [k, w] = await Promise.allSettled([kit, owner]);
          if (k.status === "rejected" && w.status === "rejected")
            throw new Error(
              `maps: both engines failed: kit: ${String(k.reason)}; owner: ${String(w.reason)}`,
            );
          let csv: string;
          if (k.status === "fulfilled" && w.status === "fulfilled") {
            const m = mergeMaps(k.value, w.value);
            csv = m.csv;
            console.error(
              `maps: ${m.both} places in both, ${m.kitOnly} kit only, ${m.ownerOnly} owner scraper only; ${m.owners} with an owner`,
            );
          } else if (k.status === "fulfilled") {
            csv = k.value;
            if (o.owner && w.status === "rejected")
              console.error(`maps: no owner field: ${String(w.reason)}`);
          } else {
            csv = (w as PromiseFulfilledResult<string>).value;
            console.error(`maps: no emails or socials, the kit failed: ${String(k.reason)}`);
          }
          const slug = (searches[0] ?? "maps")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .slice(0, 40);
          const out = resolve(o.out ?? `maps-${slug}-${new Date().toISOString().slice(0, 10)}.csv`);
          writeFileSync(out, csv);
          console.log(`${csvRows(csv)} places → ${out}`);
          console.log(`into wren: wren email import ${out} --format google-maps --niche <niche>`);
        } finally {
          if (!o.keep) {
            if (kitStarted) stopKitServer(kitDir);
            if (ownerStarted) await stopMapsServer();
          }
        }
      },
    );
  program
    .command("people [keywords...]")
    .description(
      "LinkedIn people as a lead CSV for wren (as Wren's LinkedIn); resumable: a re-run skips who is already in --out",
    )
    .option("--company <handle>", "a company's people instead of a search (keywords narrow them)")
    .option("--pages <n>", "search result pages, 10 people each", "1")
    .option("--network <degrees>", "F, S, O (1st, 2nd, 3rd+), comma list")
    .option("--enrich", "open each profile and its current employer's page: title, website, size")
    .option("--max <n>", "at most this many people", "50")
    .option("--out <file>", "the CSV (appended to when it exists)")
    .action(
      async (
        words: string[],
        o: {
          company?: string;
          pages: string;
          network?: string;
          enrich?: boolean;
          max: string;
          out?: string;
        },
      ) => {
        const sites = local().backend.sites;
        if (!sites) throw new Error("no site apis here");
        const keywords = words.join(" ");
        if (!keywords && !o.company) throw new Error("keywords, or --company <handle>");
        const max = Number(o.max) || 50;
        const q = (params: Record<string, string>) => new URLSearchParams(params).toString();
        const people = async (): Promise<Person[]> => {
          const out = o.company
            ? await sites.call(
                "linkedin",
                "GET",
                `/company/${encodeURIComponent(o.company)}/people?${q({ ...(keywords ? { keywords } : {}), max: String(max) })}`,
                {},
              )
            : await sites.call(
                "linkedin",
                "GET",
                `/search/results/people?${q({ keywords, pages: o.pages, ...(o.network ? { network: o.network } : {}) })}`,
                {},
              );
          return (out as { people: Person[] }).people;
        };
        const slug = (o.company ?? keywords)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 40);
        const file = resolve(o.out ?? `linkedin-${slug}.csv`);
        const { written, skipped } = await writeLeads(
          {
            people,
            ...(o.enrich
              ? {
                  enrich: async (p: Person) =>
                    (await sites.call(
                      "linkedin",
                      "GET",
                      `/in/${encodeURIComponent(p.vanity)}?${q({ company: "true", ...(p.current ? { prefer: p.current } : {}) })}`,
                      {},
                    )) as Profile,
                }
              : {}),
            existing: existsSync(file) ? readFileSync(file, "utf8") : null,
            append: (t) => appendFileSync(file, t),
            // A person's pace between profiles: LinkedIn watches for bursts.
            pause: () => new Promise((r) => setTimeout(r, 4_000 + Math.random() * 6_000)),
            onRow: (r, n) =>
              console.error(
                `${n}. ${r.full_name} · ${r.title} · ${r.company_name || "?"} ${r.website}`,
              ),
            onMiss: (v, why) => console.error(`   ${v}: not enriched (${why.slice(0, 120)})`),
          },
          max,
        );
        console.log(`${written} people → ${file}${skipped ? ` (${skipped} already there)` : ""}`);
        console.log(`into wren: wren email import-people ${file} --format linkedin`);
      },
    );
}
