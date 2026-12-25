/** Lead lists: `maps` (Google Maps listings) and `people` (LinkedIn). */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Command } from "commander";
import type { Person, Profile } from "../browser/flows/linkedin-reach.js";
import { writeLeads } from "../reach/linkedin-leads.js";
import {
  csvRows,
  ensureKitServer,
  ensureMapsServer,
  MAPS_KIT_BASE,
  mapsScrape,
  mergeMaps,
  stopKitServer,
  stopMapsServer,
} from "../reach/maps.js";
import type { LocalBackend } from "./backend.js";

export function registerLeadCommands(program: Command, local: LocalBackend): void {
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
        const sites = (await local()).backend.sites;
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
