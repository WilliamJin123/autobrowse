/** This machine's browsers: `browsers`, `fingerprint`, `reap`, `load`, `trim`. */
import type { Command } from "commander";
import { bold, columns, dim, warn } from "../style.js";
import type { LocalBackend } from "./backend.js";
import type { Settings } from "./config.js";

export function registerBrowserCommands(
  program: Command,
  settings: Settings,
  local: LocalBackend,
): void {
  program
    .command("fingerprint [profile]")
    .description(
      "How a browser looks to X, LinkedIn and Cloudflare: its IP's network and time zone, its page, and what gives it away. Runs in the profile, through its proxy",
    )
    .option("--headed", "show the browser")
    .option("--box", "run it on the worker behind Restate (the box: deploy/scripts/box.sh start)")
    .option("--json", "the whole reading as JSON")
    .action(
      async (
        profile: string | undefined,
        o: { headed?: boolean; box?: boolean; json?: boolean },
      ) => {
        const { fingerprint } = await import("../browser/flows/fingerprint.js");
        const flow = profile ? { ...fingerprint, site: profile } : fingerprint;
        const { clientFor, patientFor } = await import("./client.js");
        const { runLeg } = await import("../engine/leg.js");
        const got = o.box
          ? await patientFor(settings)(
              clientFor(settings)
                .browser()
                .flow({ name: "fingerprint/check", input: {}, ...(profile ? { profile } : {}) }),
            )
          : await runLeg(
              (await local({ headless: o.headed ? false : settings.browserHeadless })).parts
                .browser,
              flow,
              {},
            );
        const f = got as import("../browser/flows/fingerprint.js").Fingerprint;
        if (o.json) return console.log(JSON.stringify(f, null, 2));
        const ip = f.ip;
        console.log(
          `ip       ${ip ? `${ip.ip}  ${ip.org ?? "?"}  ${[ip.region, ip.country].filter(Boolean).join(", ")}  ${ip.timezone ?? ""}` : "unknown"}`,
        );
        const p = f.page;
        console.log(`browser  ${p.userAgent}`);
        console.log(
          `         ${p.timezone} · ${p.languages.join(",")} · ${p.cores} cores · ${p.screen.width}x${p.screen.height} · h264 ${p.h264 ? "yes" : "no"} · plugins ${p.plugins}`,
        );
        console.log(`webgl    ${p.webgl.renderer ?? "none"}`);
        console.log(`webrtc   ${p.webrtc.join(", ") || "no public IP"}`);
        console.log(f.tells.length ? `tells    ${f.tells.join("\n         ")}` : "tells    none");
        if (f.tells.length) process.exitCode = 1;
      },
    );

  program
    .command("reap")
    .description(
      "Stop browsers whose owner died (they hold their profile); a live owner's browser is never touched",
    )
    .option("--dry", "name them only")
    .action(async (o: { dry?: boolean }) => {
      const { reapCodeSignClones, reapOrphans, reapTempDirs } = await import("../browser/reap.js");
      const { expandHome } = await import("../google/auth.js");
      const gone = await reapOrphans(expandHome(settings.profilesDir), o.dry ? { dry: true } : {});
      if (!gone.length) console.log("no orphaned browsers");
      if (!o.dry) console.log(`${await reapTempDirs()} stale temp folders removed`);
      if (!o.dry)
        console.log(
          `${(await reapCodeSignClones()).length} Chrome app copies left by a killed Chrome removed`,
        );
      for (const x of gone)
        console.log(`${o.dry ? "orphan" : "stopped"} ${x.profile} (pid ${x.pid})`);
    });
  program
    .command("load")
    .description(
      "Browsers on any profile folder (with the job that launched each) and OS memory, for a host scheduler",
    )
    .option("--json", "as JSON")
    .action(async (o: { json?: boolean }) => {
      const { loadNow } = await import("../browser/load.js");
      const v = await loadNow();
      if (o.json) return console.log(JSON.stringify(v));
      console.log(
        `memory ${v.memory.level}, ${v.memory.freePct ?? "?"}% free; ${v.browsers.length} browsers`,
      );
      for (const b of v.browsers) console.log(`${b.pid}  ${b.job ?? "-"}  ${b.dir}`);
    });
  program
    .command("trim")
    .description(
      "Free disk in closed browser profiles: every cache goes, shared component files become one APFS copy; cookies and storage untouched (the worker does this daily)",
    )
    .option("--dry", "count only")
    .action(async (o: { dry?: boolean }) => {
      const { trimWording } = await import("../browser/profile-trim.js");
      const { profileTrimFor } = await import("./services.js");
      const r = await profileTrimFor(settings, o.dry ? { dry: true } : {});
      for (const line of trimWording(r, !!o.dry)) console.log(line);
      if (r.cloneError) process.exitCode = 1;
    });
  const browsers = program
    .command("browsers")
    .description(
      "Every browser of ours on this machine (opener, age, memory, job) and every explore server (idle, held); warnings name their fix",
    )
    .option("--json", "as JSON, warnings included")
    .action(async (o: { json?: boolean }) => {
      const { browsersNow, warnings } = await import("../browser/browsers.js");
      const { expandHome } = await import("../google/auth.js");
      const v = await browsersNow(expandHome(settings.profilesDir));
      if (o.json) return console.log(JSON.stringify({ ...v, warnings: warnings(v) }, null, 2));
      const ago = (s: number) =>
        s >= 86_400
          ? `${Math.floor(s / 86_400)}d`
          : s >= 3600
            ? `${Math.floor(s / 3600)}h`
            : `${Math.floor(s / 60)}m`;
      const rows = [
        ...v.browsers.map((b) => [
          String(b.pid),
          bold(b.opener),
          b.profile,
          ago(b.age),
          `${b.mb} MB`,
          b.job ? `job ${b.job}` : "",
        ]),
        ...v.explorers.map((e) => [
          `:${e.port}`,
          bold(e.site),
          e.driver,
          `up ${ago((Date.now() - Date.parse(e.startedAt)) / 1000)}`,
          `${e.mb} MB driver${e.held ? `, ${warn("held")}` : `, idle ${e.idleMinutes}m`}`,
          "",
        ]),
      ];
      for (const line of columns(rows)) console.log(line);
      console.log(
        dim(
          `${v.browsers.length} browsers, ${v.totalMb} MB (${Math.round((100 * v.totalMb) / (v.ramMb || 1))}% of RAM); ${v.explorers.length} explore servers`,
        ),
      );
      for (const w of warnings(v)) console.log(warn(w));
      // exits, escalation, hot sites and GB today (`browser/egress`)
      const { egressFor } = await import("./services-egress.js");
      for (const line of egressFor(settings).describe()) console.log(dim(`egress ${line}`));
      const { reserves } = await import("../browser/reserve.js");
      for (const [profile, r] of Object.entries(reserves()))
        console.log(
          warn(`${profile} reserved from the worker until ${r.until} (${r.by}: ${r.why})`),
        );
    });
  browsers
    .command("update-chrome")
    .description(
      "Install Chrome for Testing's last-known-good Stable (the chrome engine's build on a Mac) if it is new; keeps the newest two (the worker runs it daily)",
    )
    .option("--json", "as JSON")
    .action(async (o: { json?: boolean }) => {
      if (process.platform !== "darwin")
        throw new Error(
          "update-chrome: Chrome for Testing runs on a Mac only; Linux runs Google Chrome",
        );
      const { updateChrome } = await import("../browser/chrome-testing.js");
      const r = await updateChrome();
      if (o.json) return console.log(JSON.stringify(r, null, 2));
      console.log(
        `Chrome for Testing ${r.version}: ${r.installed ? "installed" : "already the newest"}`,
      );
      if (r.removed.length) console.log(dim(`removed ${r.removed.join(", ")}`));
      if (settings.chromeBuild !== "testing")
        console.log(warn("CHROME_BUILD=stable: the chrome engine runs Google Chrome.app"));
    });
  browsers
    .command("reserve <profile>")
    .description(
      "The worker opens no browser on <profile> until the reserve ends: its browser there closes now, its watcher pauses, its calls wait. Explore sessions still open it",
    )
    .option("--minutes <n>", "how long", "60")
    .requiredOption("--by <who>", "your session id")
    .requiredOption("--why <text>", "what it is for")
    .action(async (profile: string, o: { minutes: string; by: string; why: string }) => {
      const minutes = Number(o.minutes);
      if (!(minutes > 0 && minutes <= 24 * 60)) throw new Error("--minutes: 1 to 1440");
      const { reserve } = await import("../browser/reserve.js");
      const { browsersNow } = await import("../browser/browsers.js");
      const { expandHome } = await import("../google/auth.js");
      const r = reserve(profile, minutes, { by: o.by, why: o.why });
      const v = await browsersNow(expandHome(settings.profilesDir));
      const closed: number[] = [];
      for (const b of v.browsers.filter((b) => b.profile === profile && b.opener === "worker")) {
        process.kill(b.pid, "SIGTERM");
        closed.push(b.pid);
      }
      console.log(JSON.stringify({ profile, ...r, closed }));
    });
  browsers
    .command("unreserve <profile>")
    .description(
      "End a reserve: the worker opens <profile> again at its next call or watcher sweep",
    )
    .action(async (profile: string) => {
      const { unreserve } = await import("../browser/reserve.js");
      console.log(JSON.stringify({ profile, unreserved: unreserve(profile) }));
    });
  browsers
    .command("stop <target>")
    .description(
      "Close one by port, pid or profile: an explore server (journal kept), an orphan, a live CLI's with --force; never a worker's or a browser not ours",
    )
    .option("--forget", "an explore server: drop its journal too")
    .option("--force", "a browser a live CLI owns")
    .action(async (target: string, o: { forget?: boolean; force?: boolean }) => {
      const { browsersNow } = await import("../browser/browsers.js");
      const { expandHome } = await import("../google/auth.js");
      const v = await browsersNow(expandHome(settings.profilesDir));
      const hits = v.browsers.filter((b) => String(b.pid) === target || b.profile === target);
      if (hits.length > 1) throw new Error(`${target} is open ${hits.length} times: name a pid`);
      const b = hits[0];
      const port =
        v.explorers.find((e) => String(e.port) === target)?.port ??
        Number(/^(?:explore|agent|teach):(\d+)$/.exec(b?.opener ?? "")?.[1] ?? 0);
      if (port) {
        const { post, endProcess, CLOSE_WAIT_MS } = await import("../explore/stop.js");
        const pid = v.explorers.find((e) => e.port === port)?.pid ?? null;
        const r = await post(port, { cmd: "close", keep: !o.forget });
        if (!r.ok && r.body) throw new Error(`explore ${port} did not close: ${r.body}`);
        if (!r.ok && pid === null)
          throw new Error(`explore ${port} does not answer and names no process`);
        // no answer: the process is stuck, nothing to wait for
        const how = pid === null ? "exited" : await endProcess(pid, r.ok ? CLOSE_WAIT_MS : 0);
        return console.log(
          `closed explore ${port}${how === "exited" ? "" : ` (pid ${pid} did not ${r.ok ? "leave" : "answer"}: ended by ${how})`}${o.forget ? "" : " (journal kept: the next session on it resumes)"}`,
        );
      }
      if (!b) throw new Error(`no browser or explore server matches ${target}`);
      if (b.opener === "worker")
        throw new Error(
          `${b.profile} is the ${b.opener}'s: it may hold a gate's half-filled page; it closes itself`,
        );
      if (b.opener === "cli" && !o.force)
        throw new Error(`a live autobrowse CLI owns ${b.profile}: --force to stop it anyway`);
      if (b.opener !== "orphan" && b.opener !== "cli")
        throw new Error(`${b.profile} (pid ${b.pid}) is not ours to stop (${b.opener})`);
      process.kill(b.pid, "SIGTERM");
      console.log(`stopped ${b.profile} (pid ${b.pid}, ${b.opener})`);
    });
}
