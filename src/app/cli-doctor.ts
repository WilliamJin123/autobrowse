/** `autobrowse doctor`: what answers right now, and every issue with its fix. */
import type { Command } from "commander";
import { SITE_LOGINS } from "../auth/sites.js";
import { FILM_NEEDS, missingNeeds } from "../browser/film.js";
import { expandHome } from "../google/auth.js";
import { ringCount } from "../reach/key-ring.js";
import { reachEnv } from "../reach/key-source.js";
import { mapsReady } from "../reach/maps.js";
import { checkSite } from "../sites/facade-checks.js";
import { refusedLine } from "../sites/refused.js";
import { bold, columns, dim, good, warn } from "../style.js";
import type { LocalBackend } from "./backend.js";
import { checkRow } from "./cli-site.js";
import type { Settings } from "./config.js";
import { egressFor } from "./services-egress.js";
import { envStoreFor, keysDepFor, spentKeysFor } from "./services-keys.js";

/** A probe that fails for want of any leg: the site was never set up. */
const NEVER_CONNECTED = /not recorded|^waiting on|probe has no api leg/;

export function registerDoctorCommand(
  program: Command,
  settings: Settings,
  local: LocalBackend,
): void {
  const env = reachEnv(() => envStoreFor(settings));
  const { source } = keysDepFor(settings);
  const spent = spentKeysFor(settings);
  const profilesDir = expandHome(settings.profilesDir);
  /** Which profiles leave through which exit (`browser/egress`), or the config error. */
  const egressLine = () => {
    try {
      const lines = egressFor(settings).describe();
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
      "What answers now: search keys, the Maps scraper, browser exits, one live call per site, sign-ins, logins not yet shared, this machine's browsers, and what filming needs; exits 1 on any issue",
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
      const sites = (await local()).backend.sites;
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
      if (settings.credentialsShared === "s3") {
        const { vaultFor } = await import("./services-vault.js");
        const { logins, bytes, waiting } = vaultFor(settings).status();
        const sites = [...new Set(waiting.flatMap((w) => w.sites))];
        rows.push([
          bold("logins"),
          sites.length
            ? warn(`${sites.length} not yet in S3: ${sites.join(" ")}`)
            : good(`${logins} in S3 (${Math.ceil(bytes / 1024)} KB), none waiting`),
        ]);
        for (const site of sites) {
          const w =
            waiting.find((x) => x.sites.includes(site) && x.clash) ??
            waiting.find((x) => x.sites.includes(site));
          issues.push({
            kind: "login",
            name: site,
            why: w?.clash
              ? `another machine changed it too: \`autobrowse creds push ${site}\` keeps this one, \`creds pull ${site} --overwrite\` takes that one`
              : `only on this machine since ${w?.at.slice(0, 16)}Z (\`autobrowse creds push\`)`,
          });
        }
      }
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
}
