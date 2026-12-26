/** `autobrowse login <site>` and `autobrowse record <name>`: the recorder's command line. */
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type Command, Option } from "commander";
import type { StepRecord } from "../agent/explorer.js";
import { runJson } from "../agent/run-json.js";
import { urlWithoutQuery } from "../auth/guard.js";
import { type SecretValues, sessionHosts } from "../auth/signup.js";
import { ENGINES, engineOf, FENCE_HOPS, type FenceHops } from "../browser/engines.js";
import { windowPlace } from "../browser/window-bounds.js";
import type { Command as ExploreCommand } from "../explore/commands.js";
import { DEFAULT_IDLE_MINUTES, pidAlive } from "../explore/lease.js";
import type { Explorer } from "../explore/server.js";
import { longPost } from "../explore/wire.js";
import { expandHome, shortHome } from "../google/auth.js";
import type { LlmUsage } from "../llm/types.js";
import { redactText } from "../recorder/redact.js";
import type { LocalBackend } from "./backend.js";
import { group } from "./cli-groups.js";
import { registerTaskCommand } from "./cli-task.js";
import type { Settings } from "./config.js";
import { displayOf, headed } from "./display.js";

const ENGINE_FLAG = "--engine <engine>";
const ENGINE_HELP = `browser build for this session: ${ENGINES.join(", ")} (default: BROWSER_ENGINE)`;

import { minutesArg, portArg } from "./ports.js";
import { browserOptions, COMPILED_DIR, llmFor } from "./services.js";

/** The Claude Code session this CLI runs under, if any: who an explore session answers to. */
export const claudeOwner = (): { session?: string; alive?: () => boolean } => {
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  const pid = Number(process.env.CLAUDE_PID);
  return {
    ...(session ? { session } : {}),
    ...(Number.isInteger(pid) && pid > 1 ? { alive: () => pidAlive(pid) } : {}),
  };
};

/** POST one command to an explore session; `wait=1` holds the request across a payment gate. */
async function postCmd(
  port: number,
  tokenFile: string,
  body: unknown,
): Promise<{ ok: boolean; body: string }> {
  try {
    return await longPost(
      `http://127.0.0.1:${port}/?wait=1`,
      { authorization: `Bearer ${readFileSync(tokenFile, "utf8").trim()}` },
      JSON.stringify(body),
      15 * 60_000,
    );
  } catch (err) {
    return {
      ok: false,
      body: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
    };
  }
}

/** Long enough to fill a signup form; `creds copy` puts it back after. */
/** How long a signup by hand may take before the wait gives up. */
const HAND_WAIT_MS = 30 * 60_000;

/** A port named by hand that another start is about to listen on: say so before a browser opens. */
export function refuseClaimed(
  port: number,
  ports: { claimedByOther: (port: number) => number | null },
): void {
  const other = ports.claimedByOther(port);
  if (other !== null)
    throw new Error(
      `port ${port}: another start (pid ${other}) claimed it. Leave --port out to get a free one`,
    );
}

export function registerRecordCommands(
  program: Command,
  settings: Settings,
  local: LocalBackend,
): void {
  /** Headless as the env says unless the person asks to watch. */
  const opener = async (o: {
    headed?: boolean;
    window?: string | true;
    live?: boolean;
    engine?: string;
    restore?: string;
  }) => {
    const display = o.live
      ? { headless: true, live: true, ...(o.restore ? { restoreLastSession: true } : {}) }
      : o.window
        ? { headless: false, window: await windowPlace(o.window === true ? "full" : o.window) }
        : o.headed
          ? headed
          : undefined;
    const { explorerOpener } = await import("./backend.js");
    return explorerOpener(
      settings,
      undefined,
      o.engine ? { ...(display ?? displayOf(settings)), engine: engineOf(o.engine) } : display,
    );
  };
  program
    .command("explore <site>")
    .description(
      "Keep one browser open on the site and take commands over loopback (POST JSON to /); every act that works is journaled; `save` writes a recording",
    )
    .option("--url <url>", "start here")
    .option("--port <port>", "loopback port (default: the first free from 9090)", portArg)
    .option("--headed", "show the browser (default: BROWSER_HEADLESS)")
    .option(ENGINE_FLAG, ENGINE_HELP)
    .option(
      "--live",
      "headless, shown in the live view app on this Mac: no Chrome window, never takes the front (the default for --headed while HEADED_VIEW=live)",
    )
    .option(
      "--window [place]",
      "a real Chrome window, never the live view (films, OBS, a hand-off); it opens there: full (bare --window), center, left, right, left-third, right-third, left-two-thirds, right-two-thirds, or x,y,w,h in points or % of the free screen (60%,0%,40%,100%)",
    )
    .option(
      "--idle <minutes>",
      "close after this long with no command (journal kept); 0 = never",
      minutesArg,
      String(DEFAULT_IDLE_MINUTES),
    )
    .option(
      "--hold",
      "never idle-close (multi-loop or long human-in-the-loop work): you stop it; `doctor` flags one held over 12 h",
    )
    .option(
      "--fresh",
      "start over: drop the journal a session that died left (by default the new one resumes it, on its last page)",
    )
    .option(
      "--codes <inbox>",
      'place{secret:"code"} types the newest code this inbox got after the session opened',
    )
    .option(
      "--signup <address>",
      "a new account made by hand here: the stored (or minted) credential for that address, our phone and --codes are what place types",
    )
    .option(
      "--new-password <address>",
      'give that account (its stored credential, `site` or `site@<label>`) a password of its own, stored before the browser opens; place{secret:"password"} types it',
    )
    .option(
      "--login <sites>",
      'optional: any stored login is placeable without it (place{secret:"instagram.password"}, also .username, .code, .phone, .phoneLocal, .<detail>), only on hosts whose registrable name is the site\'s; naming it here also allows hosts that merely contain the name (signin.aws.amazon.com for aws)',
    )
    .option(
      "--files <sets>",
      'named file sets (autobrowse files sets), comma separated: the session starts with them at the ready; upload{files:["file:<name>"]}, read_file{name}',
    )
    .option(
      "--background",
      "return once the session takes commands; it keeps running (`autobrowse cmd` talks to it)",
    )
    .option("--force", "open even when memory is critical (a person's call)")
    .option(
      "--preset <name>",
      "a named bundle of Chrome flags and page scripts (proctored: fake webcam + anti-blur + fullscreen)",
    )
    .addOption(
      new Option("--restore <file>", "bring-back's tabs and Chrome's session cookies").hideHelp(),
    )
    .option(
      "--look-only",
      "read the page and go to URLs only: no click, type, script, store or flow (a page you do not trust)",
    )
    .action(
      async (
        site: string,
        o: {
          url?: string;
          port?: number;
          headed?: boolean;
          window?: string | true;
          live?: boolean;
          engine?: string;
          idle: string;
          hold?: boolean;
          codes?: string;
          newPassword?: string;
          signup?: string;
          login?: string;
          fresh?: boolean;
          files?: string;
          background?: boolean;
          force?: boolean;
          preset?: string;
          lookOnly?: boolean;
          restore?: string;
        },
      ) => {
        const { tokenFileFor, journalFileFor } = await import("../explore/server.js");
        const recordings = expandHome(settings.recordingsDir);
        const picked = o.port === undefined;
        // No --port: a fresh port, never one with a dead session's journal (that resume is by its port)
        const port =
          o.port ??
          (await (
            await import("./ports.js")
          ).claimPort({
            skip: (p) => existsSync(journalFileFor(recordings, site, `port-${p}`)),
          }));
        if (!picked) refuseClaimed(port, await import("./ports.js"));
        const tokenFile = tokenFileFor(port);
        // by memory, not by count: a 16 GB Mac and a 64 GB box each get what they can hold
        if (!o.force && !existsSync(tokenFile)) {
          const { admit, browsersNow, memoryNow } = await import("../browser/browsers.js");
          const mem = admit(await browsersNow(expandHome(settings.profilesDir)), memoryNow());
          if (mem?.stop) throw new Error(mem.text);
          // A warning: said, then the browser opens. The blank line ends the block for start.sh.
          if (mem) console.error(`${mem.text}\n`);
        }
        if (o.background) return background(site, port, tokenFile, picked);
        const journalFile = journalFileFor(recordings, site, `port-${port}`);
        if (o.fresh) rmSync(journalFile, { force: true });
        // bring-back's file: read once, then gone
        const restored = o.restore
          ? (await import("../explore/bring-back.js")).readRestore(o.restore)
          : null;
        const front = restored?.tabs[restored.active];
        const [presetName, presetArg] = o.preset?.split(":") ?? [];
        const preset = presetName
          ? (await import("../explore/presets.js")).loadPreset(presetName, presetArg)
          : null;
        const ex = await (await opener(o))(site, port, {
          tokenFile,
          journalFile,
          idleMinutes: o.hold ? 0 : Number(o.idle),
          owner: claudeOwner(),
          signIn: !o.signup,
          ...(await withLogins(await exploreSecrets(site, o), o.login, site)),
          ...(o.files ? { fileSets: listOf(o.files) } : {}),
          ...(o.lookOnly ? { lookOnly: true } : {}),
          ...(restored ? { tabs: restored.tabs.filter((_, i) => i !== restored.active) } : {}),
          ...(preset?.chrome ? { chrome: preset.chrome } : {}),
          ...(preset?.initScripts ? { initScripts: preset.initScripts } : {}),
          bringBack: {
            argv: process.argv.slice(2).filter((a) => a !== "--background"),
            start: () => startBringBack(port, tokenFile),
          },
        });
        // The token lives in an owner-only file, not in this output: logs get pasted, files do not.
        console.log(
          `exploring ${site} on http://127.0.0.1:${ex.port}\ntoken file ${tokenFile}\ncurl -s -X POST -H "Authorization: Bearer $(cat ${tokenFile})" http://127.0.0.1:${ex.port}/ -d '{"cmd":"aria"}'`,
        );
        if (preset)
          console.log(
            `preset: ${o.preset} (${preset.initScripts?.length ?? 0} init scripts, ${preset.chrome?.extra?.length ?? 0} chrome flags)`,
          );
        if (ex.files.length)
          console.log(
            `files at the ready (upload{files:["file:<name>"]}, read_file{name}):\n${ex.files
              .map((f) => `  ${f.name}: ${f.kind}, ${f.type} ${f.size}; ${f.note}`)
              .join("\n")}`,
          );
        const back = ex.resumedFrom;
        if (back)
          console.log(
            `resumed ${back.acts} journaled acts${back.url ? ` (last page ${urlWithoutQuery(back.url)})` : ""}; --fresh starts over`,
          );
        const start = front ?? o.url ?? back?.url;
        if (start)
          await fetch(`http://127.0.0.1:${ex.port}/`, {
            method: "POST",
            headers: { authorization: `Bearer ${ex.token}` },
            body: JSON.stringify({ cmd: "open", url: start }),
          });
        await ex.done;
        console.log(`explore ${site} closed`);
        (await import("./leave.js")).leave();
      },
    );

  /** The same command (or `given`), detached; back once its token file says it takes commands. */
  const background = async (
    site: string,
    port: number,
    tokenFile: string,
    picked: boolean,
    given?: string[],
  ): Promise<void> => {
    // A port asked for by name and open: the caller's own session, said so
    if (!picked && existsSync(tokenFile) && (await postCmd(port, tokenFile, { cmd: "url" })).ok)
      return console.log(`port ${port} already open`);
    // A live session that is busy keeps its token: a second start would fight it for the port.
    const { openSessions } = await import("../explore/stop.js");
    const held = openSessions().find((s) => s.port === port);
    if (held)
      throw new Error(
        `port ${port}: explore ${held.site} (pid ${held.pid}) is alive and does not answer. End it: autobrowse stop ${port}`,
      );
    rmSync(tokenFile, { force: true });
    // beside the session's journal and network log, one per session: a later session on the port never overwrites it
    const logDir = join(expandHome(settings.recordingsDir), `.explore-${site}`);
    mkdirSync(logDir, { recursive: true });
    const olds = readdirSync(logDir)
      .filter((f) => /^server-.+\.log$/.test(f))
      .sort();
    for (const f of olds.slice(0, Math.max(0, olds.length - 9)))
      rmSync(join(logDir, f), { force: true });
    const log = join(logDir, `server-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
    const argv = given ?? process.argv.slice(2).filter((a) => a !== "--background");
    // the child takes the picked port by name; this pid's claim covers it until it listens
    if (picked) argv.push("--port", String(port));
    const fd = openSync(log, "w");
    const { CLAIM_ENV } = await import("./ports.js");
    const child = spawn(
      process.execPath,
      [...process.execArgv, process.argv[1] as string, ...argv],
      {
        detached: true,
        stdio: ["ignore", fd, fd],
        env: { ...process.env, [CLAIM_ENV]: String(process.pid) },
      },
    );
    child.unref();
    let exited = false;
    child.on("exit", () => {
      exited = true;
    });
    for (let i = 0; i < 240 && !exited; i++) {
      if (existsSync(tokenFile))
        return console.log(
          `exploring ${site} on port ${port}\nlog ${log}\nwhen done: autobrowse stop ${port} achieved|failed "why"`,
        );
      await new Promise((r) => setTimeout(r, 500));
    }
    const tail = readFileSync(log, "utf8").split("\n").slice(-20).join("\n");
    throw new Error(
      `explore ${site} did not start; log ${log}:\n${tail.replace(/[\w-]{30,}/g, "<tok>")}`,
    );
  };

  /** The hub's Bring back: `bring-back <port>`, detached; this server is the one it closes. */
  const startBringBack = (port: number, tokenFile: string) => {
    const fd = openSync(join(dirname(tokenFile), `explore-${port}-back.log`), "w");
    spawn(
      process.execPath,
      [...process.execArgv, process.argv[1] as string, "bring-back", String(port)],
      {
        detached: true,
        stdio: ["ignore", fd, fd],
      },
    ).unref();
  };

  program
    .command("hub")
    .description(
      "Open the live hub (Autobrowse Live, also in Spotlight and the Dock) behind the front app (⌘Tab to it): every session on this Mac, headless runs as rows you open to watch. It stays while its window is open",
    )
    .option(
      "--restart",
      "replace a hub from an older build (explore rows come back at their next ask)",
    )
    .action(async (o: { restart?: boolean }) => {
      const { openHub } = await import("../browser/live-hub.js");
      const r = await openHub({ restart: o.restart === true });
      if (r.stale)
        console.log("the hub up is from an older build: `autobrowse hub --restart` replaces it");
    });

  program
    .command("open <profile> [url]")
    .description(
      "A stored account's own profile in a Chrome window, for you (instagram@lana): the same sign-in the runs use, no copy. Worker calls on it wait while the window is open",
    )
    .action(async (asked: string, url: string | undefined) => {
      const [{ browserOptions }, { openPlan, holderOfDir }, browsers, reap, engines, session] =
        await Promise.all([
          import("./services-browser.js"),
          import("./open-profile.js"),
          import("../browser/browsers.js"),
          import("../browser/reap.js"),
          import("../browser/engines.js"),
          import("../browser/session.js"),
        ]);
      const { SITE_LOGINS } = await import("../auth/sites.js");
      const { expandHome } = await import("../google/auth.js");
      const opts = browserOptions(settings);
      const engine = opts.engine ?? "chrome";
      const profile = (await opts.profileName?.(asked)) ?? asked;
      const profileDir = engines.profileDirOf(expandHome(settings.profilesDir), profile, engine);
      if (!existsSync(profileDir))
        throw new Error(`no profile ${profile}: \`autobrowse browsers\` lists them`);
      const procs = await reap.listProcs().catch(() => []);
      const plan = openPlan(profile, url, {
        profileDir,
        exit: opts.egress?.exitFor(profile)?.name ?? null,
        holder: holderOfDir(procs, profileDir, (p, d) => browsers.holderPid(p, d)),
        logins: SITE_LOGINS,
      });
      if (!plan.open) throw new Error(plan.why);
      await session.openInWindow(profileDir, plan.urls, engine, opts.chromeBuild);
      console.log(
        plan.again
          ? `${profile}: its window is open already; ${plan.urls[0] ?? "it"} opens there`
          : `${profile} opened in Chrome; worker calls on it wait until you quit that Chrome (⌘Q)`,
      );
    });

  program
    .command("bring-back <port>")
    .description(
      "An explore session the person moved to Chrome (⌘⇧O) comes back to the live view on its port: Chrome quits and saves its tabs, the session reopens them with its journal and sign-ins (the hub's Bring back runs this)",
    )
    .action(async (p: string) => {
      const port = Number(p);
      const { tokenFileFor } = await import("../explore/server.js");
      const { bringBack } = await import("../explore/bring-back.js");
      const back = await bringBack(port, { log: (l) => console.log(l) });
      console.log(`${back.tabs} tab${back.tabs === 1 ? "" : "s"} to reopen`);
      await background(back.site, port, tokenFileFor(port), false, back.argv);
    });

  program
    .command("cmd <json> [rest...]")
    .description(
      'One command to an explore session (`{"cmd":"aria"}`, click, read, save, close…); prints its JSON answer, masked. In a task: `cmd finish \'{"status":"done","output":…}\'` ends it, `cmd human "<reason>"` asks William, `cmd wait [minutes]` (in the background) waits for his note. `cmd help` lists every command and its keys',
    )
    .option(
      "--port <port>",
      "the session's port or its site (default: the task's session, else this Claude session's one session)",
    )
    .action(async (first: string, more: string[], o: { port?: string }) => {
      const { cmdWords, finishTask } = await import("./task.js");
      const { parseCmd } = await import("../explore/command-input.js");
      const { verb: json, rest } = cmdWords(first, more);
      if (json === "help")
        return console.log((await import("../explore/commands.js")).commandHelp(rest[0]));
      if (json === "finish") return console.log(finishTask(process.env, rest.join(" ")).said);
      const { tokenFileFor } = await import("../explore/server.js");
      const { minePort } = await import("../explore/stop.js");
      const named = o.port ?? process.env.AUTOBROWSE_TASK_PORT ?? "";
      const port = /^\d+$/.test(named)
        ? portArg(named)
        : minePort(undefined, undefined, named || undefined);
      const tokenFile = tokenFileFor(port);
      if (!existsSync(tokenFile))
        throw new Error(`no explore session on ${port}: autobrowse explore <site> --background`);
      const res =
        json === "wait"
          ? await (await import("../explore/wait-note.js")).waitNote(
              (b) => postCmd(port, tokenFile, b),
              rest[0] ? Number(rest[0]) : undefined,
            )
          : await postCmd(
              port,
              tokenFile,
              json === "human" ? { cmd: "human", why: rest.join(" ") } : parseCmd(json),
            );
      console.log(res.body);
      if (!res.ok) process.exitCode = 1;
    });

  registerTaskCommand(program, settings, {
    open: async (site, port, extra) => (await opener({ live: true }))(site, port, extra),
    secrets: async (site, o) => withLogins(await exploreSecrets(site, o), undefined, site),
  });

  program
    .command("port")
    .description(
      "Claim the first free session port from 9090 and print it: start.sh with no port. Passes over ports with a dead session's journal of --site",
    )
    .option("--site <site>", "the session's site, or desktop:<name>")
    .option("--for <pid>", "the claim lapses when this pid ends (default: the caller)")
    .action(async (o: { site?: string; for?: string }) => {
      const { claimPort } = await import("./ports.js");
      const { sessionJournalFor } = await import("../explore/journal.js");
      const recordings = expandHome(settings.recordingsDir);
      const site = o.site;
      const port = await claimPort({
        pid: o.for ? Number(o.for) : process.ppid,
        skip: (p) => site !== undefined && existsSync(sessionJournalFor(recordings, site, p)),
      });
      console.log(port);
    });

  program
    .command("stop [port|site] [outcome] [why...]")
    .description(
      'End an explore session: the verdict (achieved|failed "why"), then browser and socket closed. No port: this Claude session\'s one open session',
    )
    .option("--hook", "Claude Code's SubagentStop hook: close what the ended agent left open")
    .action(
      async (
        port: string | undefined,
        outcome: string | undefined,
        why: string[],
        o: { hook?: boolean },
      ) => {
        const { stopMain } = await import("../explore/stop.js");
        process.exitCode = await stopMain(
          o.hook ? ["--hook"] : [port, outcome, ...why].filter((a) => a !== undefined),
        );
      },
    );

  const listOf = (v: string) =>
    v
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);

  /**
   * What `place` may type in an explore session: codes from an inbox, a minted password, and in
   * every session `code@<address>` (designs/2026-12-04-email-codes.md). A bare `code` with no
   * `--codes` or `--signup` is the code sent to the address the session last typed.
   */
  const exploreSecrets = async (
    site: string,
    o: { url?: string; codes?: string; newPassword?: string; signup?: string },
  ): Promise<{ secrets?: SecretValues; secretHosts?: (host: string) => boolean }> => {
    const { codeAddress, codeSecrets, mintCredential, mintPassword, signupSecrets } = await import(
      "../auth/signup.js"
    );
    const { codesFor, credentialsFor, gmailFor, mailSpecsFor, ourPhone } = await import(
      "./services.js"
    );
    const { noMail } = await import("../mail/registry.js");
    const opened = new Date();
    const codes = codesFor(settings, gmailFor(settings));
    const sources = mailSpecsFor(settings);
    // one reader per address: a resend is a new code, not the one placed
    const readers = new Map<string, SecretValues>();
    const sentTo: SecretValues = async (address, ask) => {
      if (!sources(address).length) throw new Error(`place: ${noMail(address)}`);
      const read = readers.get(address) ?? codeSecrets(codes, address, opened);
      readers.set(address, read);
      return read("code", ask);
    };
    const own = async (): Promise<SecretValues | null> => {
      if (o.signup) {
        // A stalled attempt at the same address keeps its password: never a second one.
        const inbox = await readableInbox(o.codes ?? o.signup);
        const cred = await mintCredential(credentialsFor(settings), {
          site,
          email: o.signup,
          inbox,
        });
        return signupSecrets({
          cred,
          codes,
          since: opened,
          phone: ourPhone(settings),
          publicPhone: settings.publicPhone ?? null,
        });
      }
      if (!o.codes && !o.newPassword) return null;
      const code = o.codes ? codeSecrets(codes, await readableInbox(o.codes), opened) : null;
      const cred = o.newPassword
        ? (await mintPassword(credentialsFor(settings), site, o.newPassword)).cred
        : null;
      return async (name, ask) => {
        if (name === "code") return code ? code(name, ask) : null;
        if (name === "password") return cred?.password ?? null;
        if (name === "email") return cred?.username ?? null;
        return null;
      };
    };
    const flags = await own();
    const fixedInbox = Boolean(o.codes || o.signup);
    return {
      secrets: async (name, ask) => {
        const address = codeAddress(name);
        if (address) return sentTo(address, ask);
        const got = flags ? await flags(name, ask) : null;
        if (got !== null || name !== "code" || fixedInbox) return got;
        return ask?.address ? sentTo(ask.address, ask) : null;
      },
      // a minted login's email, password and code: any host, audited, as a stored login's (William 12-10;
      // 12-06 for stored). Signups hand off to other hosts: twosigma.avature.net → careers.twosigma.com
      secretHosts: () => true,
    };
  };

  /**
   * `exploreSecrets` plus stored logins, each held to its own hosts: the session's site and
   * `--login` names by name, every other one looked up when placed (no restart) and held to
   * its registrable name.
   */
  const withLogins = async (
    base: { secrets?: SecretValues; secretHosts?: (host: string) => boolean },
    login?: string,
    /** The session's own site: its details (`costco.memberNumber`) need no `--login`. */
    own?: string,
  ): Promise<{
    secrets?: SecretValues;
    secretHosts?: (host: string, secret: string) => boolean;
  }> => {
    const sites = [
      ...new Set([
        ...(own ? [own] : []),
        ...(login ?? "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      ]),
    ];
    const { loginSecrets } = await import("../auth/signup.js");
    const { codesFor, credentialsFor, gmailFor, ourPhone } = await import("./services.js");
    const l = loginSecrets(
      credentialsFor(settings),
      sites,
      {
        ...(base.secrets ? { secrets: base.secrets } : {}),
        ...(base.secretHosts ? { hosts: base.secretHosts } : {}),
      },
      {
        codes: { source: codesFor(settings, gmailFor(settings)), since: new Date() },
        phone: ourPhone(settings),
        others: true,
      },
    );
    return { secrets: l.secrets, secretHosts: l.hosts };
  };

  /** An inbox this system reads codes from, or why not. */
  const readableInbox = async (inbox: string): Promise<string> => {
    const { mailSpecsFor } = await import("./services.js");
    if (!mailSpecsFor(settings)(inbox).length) {
      const { noMail } = await import("../mail/registry.js");
      throw new Error(noMail(inbox));
    }
    return inbox;
  };

  program
    .command("record <name>")
    .description(
      "Record a chore: a headed browser with an observer, play/pause from this terminal, optional terminal capture",
    )
    .option("--site <site>", "use this site's logged-in profile", "scratch")
    .option("--url <url>", "start here")
    .option("--terminal", "also record a shell session in this terminal after the browser closes")
    .option(ENGINE_FLAG, ENGINE_HELP)
    .action(
      async (
        name: string,
        o: { site: string; url?: string; terminal?: boolean; engine?: string },
      ) => {
        const { recordChore } = await import("../recorder/index.js");
        // a person records: Chrome's own window, the observer's journal reads it
        const display = o.engine ? { ...headed, engine: engineOf(o.engine) } : headed;
        const opts = { ...browserOptions(settings, display), headedView: "window" as const };
        if (opts.tier !== "local") throw new Error("record needs BROWSER=local");
        const dir = await recordChore({
          name,
          site: o.site,
          startUrl: o.url ?? null,
          terminal: o.terminal ?? false,
          recordingsDir: settings.recordingsDir,
          browser: opts,
          io: { stdin: process.stdin, stdout: process.stdout },
        });
        console.log(`recording saved to ${dir}`);
      },
    );

  program
    .command("agent <site> <goal>")
    .description(
      "An agent explores the site toward the goal, journaling every act; `--save <name>` writes the recording to compile. Loopback stays open for pause/resume.",
    )
    .option("--url <url>", "start here")
    .option("--input <k=v...>", "named values the goal may use (a file path, a domain)")
    .option("--save <name>", "recording name; default = from the goal")
    .option(
      "--codes <inbox>",
      'an inbox this system reads (autobrowse accounts): the agent may place{secret:"code"} with the code the site emails there',
    )
    .option("--max-steps <n>", "step budget", "25")
    .option("--port <port>", "loopback port (default: the first free from 9090)", portArg)
    .option("--headed", "show the browser (default: BROWSER_HEADLESS)")
    .option(
      "--json <file>",
      "write the run as JSON after every step: verdict, steps, a screenshot per look (what a benchmark reads)",
    )
    .option(
      "--no-sign-in",
      "never sign in with a stored account (a benchmark task, a stranger's site)",
    )
    .option("--no-os", "no desktop or shell acts: the browser only (task text you did not write)")
    .option(
      "--allow-domains <domains...>",
      "fence the top frame to the site's own hosts, the --url domain and these; any other navigation fails unsent",
    )
    .addOption(
      new Option(
        "--fence-hops <mode>",
        "off Chromium: block = refuse the run; blank = a redirect hop's outside page loads, is blanked, its answer dropped (default: FENCE_HOPS)",
      ).choices(FENCE_HOPS),
    )
    .action(
      async (
        site: string,
        goal: string,
        o: {
          url?: string;
          input?: string[];
          save?: string;
          codes?: string;
          maxSteps: string;
          port?: number;
          headed?: boolean;
          json?: string;
          signIn: boolean;
          os: boolean;
          allowDomains?: string[];
          fenceHops?: FenceHops;
        },
      ) => {
        let secrets: AgentRun["secrets"] = null;
        if (o.codes) {
          const { codeSecrets, signupHosts } = await import("../auth/signup.js");
          const { codesFor, gmailFor } = await import("./services.js");
          secrets = {
            names: ["code"],
            values: codeSecrets(
              codesFor(settings, gmailFor(settings)),
              await readableInbox(o.codes),
              new Date(),
            ),
            hosts: signupHosts(site, o.url ?? null),
          };
        }
        await runAgent(settings, {
          site,
          goal,
          url: o.url ?? null,
          inputs: parseInputs(o.input),
          secrets,
          save: o.save ?? slug(goal),
          maxSteps: Number(o.maxSteps),
          port: o.port,
          headed: o.headed ?? false,
          signIn: o.signIn,
          desktop: o.os,
          ...(o.json ? { json: o.json } : {}),
          ...(o.allowDomains ? { allowDomains: o.allowDomains } : {}),
          ...(o.fenceHops ? { fenceHops: o.fenceHops } : {}),
        });
      },
    );

  group(group(program, "workspace"), "inbox")
    .command("accounts <inbox>")
    .description(
      "Give a sending inbox the free accounts in FREE_ACCOUNTS (src/auth/free-accounts.ts): email ones by `signup`, Google ones by `login` through the inbox's own Google; skips what it already holds",
    )
    .option("--dry-run", "say what each account needs, do nothing")
    .action(async (inbox: string, o: { dryRun?: boolean }) => {
      const { FREE_ACCOUNTS, freeAccountStep } = await import("../auth/free-accounts.js");
      const { credentialsFor } = await import("./services.js");
      const store = credentialsFor(settings);
      const failed: string[] = [];
      for (const a of FREE_ACCOUNTS) {
        const step = await freeAccountStep(store, a, inbox);
        if (step.kind === "made") {
          console.log(`${a.site}: made (${step.key})`);
          continue;
        }
        const runs =
          step.kind === "signup"
            ? [["signup", a.site, "--email", inbox, "--url", a.url]]
            : [
                ...(step.stored
                  ? []
                  : [["creds", "via", step.key, "google", "--account", inbox, "--url", a.url]]),
                ["login", step.key],
              ];
        console.log(`${a.site}: ${runs.map((r) => `autobrowse ${r.join(" ")}`).join(", then ")}`);
        if (o.dryRun) continue;
        for (const args of runs) {
          // Its own process: each signup or login opens and closes its own browser.
          if ((await autobrowse(args)) !== 0) {
            failed.push(a.site);
            break;
          }
        }
      }
      if (failed.length) throw new Error(`${inbox}: not done on ${failed.join(", ")} (see above)`);
    });

  /** This CLI again, as a child, with the output passed through; its exit code. */
  async function autobrowse(args: string[]): Promise<number> {
    const { spawn } = await import("node:child_process");
    const entry = process.argv[1] ?? "";
    return new Promise((res) =>
      spawn(process.execPath, [...process.execArgv, entry, ...args], { stdio: "inherit" }).on(
        "exit",
        (code) => res(code ?? 1),
      ),
    );
  }

  program
    .command("signup <site>")
    .description(
      "Make an account: the password is minted and stored sealed under <site> first, then the agent fills the signup placing email/password/code/phone by name (it never sees them); hands off at a captcha",
    )
    .option(
      "--email <address>",
      "the account's address; its codes are read from this inbox (default: your `signup` account, autobrowse accounts)",
    )
    .option("--for <purpose>", "which of your accounts makes it: signup, pays, …", "signup")
    .option("--inbox <address>", "read codes here instead (when --email is an alias of this inbox)")
    .option("--name <name>", "shown name")
    .option("--handle <handle>", "username or handle to ask for")
    .option("--birthday <date>", "when the form insists")
    .option("--url <url>", "the signup page (default: the site's home)")
    .option("--anyway", "sign up even if the site already knows the address")
    .option(
      "--by-hand",
      "the site's signup page has a bot check: open it in your own browser with the password on the clipboard, and wait for the site's first mail",
    )
    .option("--max-steps <n>", "step budget", "40")
    .option("--port <port>", "loopback port (default: the first free from 9090)", portArg)
    .option("--headed", "show the browser (default: BROWSER_HEADLESS)")
    .action(
      async (
        site: string,
        o: {
          email?: string;
          for: string;
          inbox?: string;
          name?: string;
          handle?: string;
          birthday?: string;
          url?: string;
          anyway?: boolean;
          byHand?: boolean;
          maxSteps: string;
          port?: number;
          headed?: boolean;
        },
      ) => {
        const {
          accountKey,
          mintCredential,
          SIGNUP_SECRETS,
          signupGoal,
          signupHosts,
          signupSecrets,
        } = await import("../auth/signup.js");
        const { codesFor, credentialsFor, gmailFor, identitiesFor, ourPhone } = await import(
          "./services.js"
        );
        const { identityFor } = await import("../auth/identities.js");
        let email = o.email;
        if (!email) {
          const id = identityFor(await identitiesFor(settings).list(), o.for);
          if (!id)
            throw new Error(
              `no account for ${o.for}: autobrowse accounts add <address> --for ${o.for}, or give --email`,
            );
          email = id.address;
        }
        const inbox = o.inbox ?? email;
        // A secondary domain of our Workspace reads through delegation too: one search proves it.
        const readable =
          (await import("./services.js")).mailSpecsFor(settings)(inbox).length > 0 ||
          (await gmailFor(settings)
            .search(inbox, "in:inbox", 1)
            .then(() => true)
            .catch(() => false));
        if (!readable)
          throw new Error(
            `${inbox}'s inbox is not readable, so the signup's code would never arrive: site setup gmail consent --account ${inbox} first, or --inbox one that is (autobrowse accounts)`,
          );
        // `x@wren` names the credential; the site's pages and flows are `x`'s.
        const key = await accountKey(credentialsFor(settings), site, email);
        site = site.split("@")[0] ?? site;
        // Look before creating. An address the site already knows needs a
        // password reset, not a second account — and only the site's own mail
        // can tell the two apart, whatever its pages say.
        const { lookForSiteAccount } = await import("./services.js");
        const look = await lookForSiteAccount({
          settings,
          site,
          email,
          inbox,
          headed: o.headed ?? false,
        });
        for (const line of look.why) console.log(`  ${line}`);
        if (look.verdict === "exists" && !o.anyway)
          throw new Error(
            `${site} already knows ${email}: reset its password instead (autobrowse login ${site}, or the site's forgot page), or pass --anyway`,
          );
        const account = {
          site: key,
          email,
          ...pick(o, ["inbox", "name", "handle", "birthday"]),
        };
        const cred = await mintCredential(credentialsFor(settings), account);
        console.log(`stored a new credential as ${key} (creds list); now the signup`);
        if (o.byHand) {
          await signUpByHand(site, {
            key,
            email,
            inbox,
            handle: o.handle ?? null,
            url: o.url ?? null,
          });
          return;
        }
        // A site whose account is made by a call needs no browser at all.
        const { API_SIGNUPS } = await import("../auth/signup.js");
        const apiSignup = API_SIGNUPS[site];
        if (apiSignup) {
          const { httpClient } = await import("../clients/http.js");
          const { sinkFor } = await import("./services.js");
          const made = await apiSignup({
            http: httpClient(),
            cred,
            handle: o.handle ?? null,
          });
          console.log(`${site}: ${made.note}`);
          if (made.token) {
            const { WouldReplace } = await import("credvault");
            // Another account's token under the name stays: this account mints its own later.
            const kept = await sinkFor(settings)
              .put(made.token.name, made.token.value)
              .then(
                () => true,
                (err: unknown) => {
                  if (!(err instanceof WouldReplace)) throw err;
                  return false;
                },
              );
            console.log(
              kept
                ? `kept its token as ${made.token.name} (env list)`
                : `${made.token.name} holds another value: this account's token was not kept (mint one: autobrowse site setup ${site} token)`,
            );
          }
          const store = credentialsFor(settings);
          const held = await store.get(key);
          if (held) await store.put(key, { ...held, madeAt: new Date().toISOString() });
          return;
        }
        const phone = ourPhone(settings);
        const secrets = signupSecrets({
          cred,
          codes: codesFor(settings, gmailFor(settings)),
          since: new Date(),
          phone,
          publicPhone: settings.publicPhone ?? null,
        });
        // The browser runs as the new account's key (`reddit@alt`), so a
        // sibling account's signed-in profile (`reddit`) never answers the signup.
        const { achieved } = await runAgent(settings, {
          site: key,
          goal: signupGoal({ ...account, site }, phone, settings.publicPhone ?? null),
          url: o.url ?? null,
          inputs: {},
          secrets: {
            names: SIGNUP_SECRETS,
            values: secrets,
            hosts: signupHosts(site, o.url ?? null),
          },
          save: `signup-${site}`,
          signIn: false,
          maxSteps: Number(o.maxSteps),
          port: o.port,
          headed: o.headed ?? false,
        });
        if (achieved) {
          // The account exists now: `needs` stops asking for it.
          const store = credentialsFor(settings);
          const made = await store.get(key);
          if (made) await store.put(key, { ...made, madeAt: new Date().toISOString() });
          console.log(`${key}: account made; copied to the store`);
        }
      },
    );

  /**
   * The person fills the signup in their own browser (a bot check guards
   * it); everything around it stays automatic. The password is the one just
   * minted and sealed, handed over on the clipboard; the site's first mail to
   * the inbox is the proof the account exists, so the credential is marked
   * made without anyone saying so.
   */
  async function signUpByHand(
    site: string,
    a: { key: string; email: string; inbox: string; handle: string | null; url: string | null },
  ): Promise<void> {
    const { SIGNUP_PAGES } = await import("../auth/signup.js");
    const { RESET_FORMS, watchForSiteMail } = await import("../auth/exists.js");
    const { credentialsFor, gmailFor } = await import("./services.js");
    const { CLIPBOARD_MS, macClipboard } = await import("./cli-env.js");
    const page = a.url ?? SIGNUP_PAGES[site];
    if (!page) throw new Error(`no signup page mapped for ${site}: give --url`);
    const store = credentialsFor(settings);
    const cred = await store.get(a.key);
    if (!cred?.password) throw new Error(`no minted password for ${a.key}`);
    const since = new Date();
    await macClipboard(cred.password, CLIPBOARD_MS);
    if (process.platform === "darwin") {
      const { execFile } = await import("node:child_process");
      execFile("open", [page]);
    }
    console.log(
      [
        `${page} — in your own browser`,
        `  email     ${a.email}`,
        ...(a.handle ? [`  username  ${a.handle}`] : []),
        `  password  on the clipboard for ${CLIPBOARD_MS / 60_000} min (creds copy ${a.key} puts it back)`,
      ].join("\n"),
    );
    const form = RESET_FORMS[site];
    if (!form) {
      console.log(
        `no sender mapped for ${site}: when you are done, autobrowse creds made ${a.key}`,
      );
      return;
    }
    console.log(
      `waiting for ${site}'s first mail to ${a.inbox} (up to ${HAND_WAIT_MS / 60_000} min)…`,
    );
    const hit = await watchForSiteMail({
      form,
      inbox: a.inbox,
      mail: gmailFor(settings),
      since,
      waitMs: HAND_WAIT_MS,
    });
    if (!hit)
      throw new Error(
        `no mail from ${site} yet: finish the signup, then autobrowse creds made ${a.key}`,
      );
    // A site that asked for a username signs in with it; the address stays as the codes inbox.
    const held = await store.get(a.key);
    if (held)
      await store.put(a.key, {
        ...held,
        ...(a.handle ? { username: a.handle, codesInbox: a.inbox } : {}),
        madeAt: new Date().toISOString(),
      });
    console.log(
      `${site} wrote ("${hit.subject}"): account made. autobrowse needs shows what is next`,
    );
  }

  program
    .command("known <site>")
    .description(
      "Does the site already have an account on this address? Its forgot-password page is asked to write, and the inbox answers; nothing is changed either way",
    )
    .option(
      "--email <address>",
      "the address to ask about (default: your `signup` account, autobrowse accounts)",
    )
    .option("--for <purpose>", "which of your accounts to ask about: signup, pays, …", "signup")
    .option("--inbox <address>", "read the answer here instead (when --email is an alias of it)")
    .option("--headed", "show the browser (default: BROWSER_HEADLESS)")
    .action(
      async (
        site: string,
        o: { email?: string; for: string; inbox?: string; headed?: boolean },
      ) => {
        const { identitiesFor, lookForSiteAccount } = await import("./services.js");
        const { identityFor } = await import("../auth/identities.js");
        let email = o.email;
        if (!email) {
          const id = identityFor(await identitiesFor(settings).list(), o.for);
          if (!id)
            throw new Error(
              `no account for ${o.for}: autobrowse accounts add <address> --for ${o.for}, or give --email`,
            );
          email = id.address;
        }
        const look = await lookForSiteAccount({
          settings,
          site,
          email,
          inbox: o.inbox ?? email,
          headed: o.headed ?? false,
        });
        for (const line of look.why) console.log(`  ${line}`);
        console.log(`${site} · ${email}: ${look.verdict}`);
      },
    );

  program
    .command("repair <failure> [goal]")
    .description(
      "A flow stopped (its <stamp>.failure.json is under the artifacts dir): the agent picks up on that page toward the flow's goal, or the goal you give, and records the way through",
    )
    .option("--input <k=v...>", "named values the goal may use")
    .option("--max-steps <n>", "step budget", "25")
    .option("--port <port>", "loopback port (default: the first free from 9090)", portArg)
    .option("--headed", "show the browser (default: BROWSER_HEADLESS)")
    .action(
      async (
        failure: string,
        goal: string | undefined,
        o: { input?: string[]; maxSteps: string; port?: number; headed?: boolean },
      ) => {
        const { readFailure, repairGoal, repairName } = await import("../agent/repair.js");
        const record = readFailure(failure);
        console.log(`repairing ${record.site}/${record.flow} (${record.kind}: ${record.error})`);
        await runAgent(settings, {
          site: record.site,
          goal: repairGoal(record, goal),
          url: record.url,
          inputs: parseInputs(o.input),
          save: repairName(record),
          maxSteps: Number(o.maxSteps),
          port: o.port,
          headed: o.headed ?? false,
        });
      },
    );

  program
    .command("heal <failure>")
    .description(
      "A failed compiled step: the agent finishes it on the page, the step is rewritten from what it did, the flow is proven again",
    )
    .option("--no-prove", "rewrite only; skip the proof run")
    .action(async (failure: string, o: { prove: boolean }) => {
      const { healLine } = await import("../agent/heal.js");
      const { readFailure } = await import("../agent/repair.js");
      const { backend } = await local({ proveAfterHeal: o.prove });
      if (!backend.heal)
        throw new Error("heal needs a model: set a model key or LLM_PROVIDER=claude-code");
      const out = await backend.heal(readFailure(failure, backend.artifactsDir));
      console.log(healLine(out));
      if (out.status !== "healed") process.exitCode = 1;
    });
  program
    .command("compile <name>")
    .description(
      `Recording → workflow module under ${COMPILED_DIR}, with its editable outline.json beside it`,
    )
    .option("--no-llm", "skip the model pass (names, proofs); pure template output")
    .option("--from-outline", "re-render <name>'s edited outline.json instead of re-structuring")
    .option(
      "--finish",
      "then a model finishes it (plan inputs, send gate, proof read) until tsc and its test pass",
    )
    .action(async (name: string, o: { llm: boolean; fromOutline?: boolean; finish?: boolean }) => {
      const { loadRecording } = await import("../recorder/store.js");
      const { backend } = await local({ llm: o.llm });
      if (o.llm && !backend.llm) console.log("no model key set; template output only");
      let out: Awaited<ReturnType<typeof backend.compile>>;
      if (o.fromOutline) {
        if (!backend.outline) throw new Error("no outline editor here");
        const outline = await backend.outline.load(name);
        if (!outline) throw new Error(`${name} has no outline.json under ${COMPILED_DIR}`);
        out = await backend.outline.save(name, outline);
      } else {
        out = await backend.compile(await loadRecording(backend.recordingsDir, name));
      }
      for (const f of Object.keys(out.files))
        console.log(shortHome(join(COMPILED_DIR, out.outline.name, f)));
      if (out.defaultsFile)
        console.log(`${shortHome(out.defaultsFile)}  (your values; the module names none)`);
      for (const n of out.notes ?? []) console.log(`script: ${redactText(n)}`);
      if (out.lint.length) {
        const { formatHits } = await import("../compiler/index.js");
        console.log(`personal data left (make it a plan field):\n${formatHits(out.lint)}`);
      }
      if (out.usage)
        console.log(`model: ${out.usage.inputTokens} in / ${out.usage.outputTokens} out`);
      console.log(
        `steps: ${out.outline.steps.map((s) => `${s.name}${s.irreversible ? "!" : ""}`).join(" → ")}`,
      );
      if (o.finish) {
        if (!backend.finish) throw new Error("--finish needs a model: set a model key");
        console.log(finishLine(await backend.finish(out.outline.name)));
      }
    });
  program
    .command("finish <name>")
    .description(
      `A model finishes the compiled workflow under ${COMPILED_DIR}/<name> (plan inputs, a send gate before the irreversible step, a proof read, a gate test), judged by tsc and its test; the files stay as they were when it gives up`,
    )
    .option("--brief <text>", "something to tell the model (what to add, what the site does)")
    .option("--rounds <n>", "model rounds before it gives up", "3")
    .action(async (name: string, o: { brief?: string; rounds: string }) => {
      const { backend } = await local();
      if (!backend.finish) throw new Error("finish needs a model: set a model key");
      const out = await backend.finish(name, {
        ...(o.brief ? { brief: o.brief } : {}),
        rounds: Number(o.rounds),
        onRound: (round, errors) =>
          console.log(`round ${round} failed: ${errors.split("\n").slice(0, 2).join(" ")}`),
      });
      console.log(finishLine(out));
      if (out.status === "gave-up") process.exitCode = 1;
    });
}

function finishLine(out: {
  status: string;
  rounds: number;
  summary: string;
  usage: { inputTokens: number; outputTokens: number };
}): string {
  return `finish: ${out.status} after ${out.rounds} round(s), ${out.usage.inputTokens} in / ${out.usage.outputTokens} out — ${out.summary}`;
}

interface AgentRun {
  site: string;
  goal: string;
  url: string | null;
  inputs: Record<string, string>;
  save: string;
  maxSteps: number;
  /** Unset: the first free from 9090. */
  port?: number | undefined;
  headed: boolean;
  /** False on a signup: its page offers "continue with Google", which is not a login wall. */
  signIn?: boolean;
  /** Named values the agent may `place` and never sees; `hosts` says where they may land. */
  secrets?: {
    names: readonly string[];
    values: SecretValues;
    hosts: (host: string) => boolean;
  } | null;
  /** False: the agent gets no os acts. */
  desktop?: boolean;
  /** The run as JSON here, rewritten after every step, so a killed run still leaves its evidence. */
  json?: string;
  /** Set: the top frame is fenced to the site's hosts, the start URL's domain and these (`sessionHosts`). */
  allowDomains?: readonly string[];
  /** Off Chromium: refuse the fenced run, or blank a redirect hop's page (`FENCE_HOPS`). */
  fenceHops?: FenceHops;
}

/** One agent session: explore server up, agent to the goal, journal saved as a recording. */
async function runAgent(settings: Settings, r: AgentRun): Promise<{ achieved: boolean }> {
  const { exploreWithAgent } = await import("../agent/explorer.js");
  const llm = llmFor(settings);
  if (!llm) throw new Error("the agent needs a model: set LLM_PROVIDER and its key");
  const { tokenFileFor } = await import("../explore/server.js");
  const port = r.port ?? (await (await import("./ports.js")).claimPort());
  // The token goes to its file, never the terminal: `autobrowse cmd` reads it from there.
  const { explorerOpener } = await import("./backend.js");
  const ex = await explorerOpener(settings, undefined, r.headed ? headed : undefined)(
    r.site,
    port,
    {
      tokenFile: tokenFileFor(port),
      // no `flow` command to hand a guessed wall to
      signInOn: "any",
      ...(r.secrets ? { secrets: r.secrets.values, secretHosts: r.secrets.hosts } : {}),
      ...(r.signIn === false ? { signIn: false } : {}),
      ...(r.allowDomains ? { allowHosts: sessionHosts(r.site, r.url, r.allowDomains) } : {}),
      ...(r.fenceHops ? { fenceHops: r.fenceHops } : {}),
    },
  );
  console.log(`agent on ${r.site}; pause: autobrowse cmd '{"cmd":"pause"}' --port ${ex.port}`);
  const shots: string[] = [];
  const steps: StepRecord[] = [];
  const t0 = Date.now();
  const writeJson = (end?: { achieved: boolean; summary: string; usage: LlmUsage }) => {
    if (r.json)
      writeFileSync(r.json, JSON.stringify(runJson(r.goal, steps, shots, t0, end), null, 2));
  };
  // A screenshot before every look: the page each model call saw.
  const explorer: Explorer = r.json
    ? Object.assign(Object.create(ex) as Explorer, {
        exec: async (c: ExploreCommand) => {
          if (c.cmd === "aria") {
            const shot = (await ex.exec({ cmd: "screenshot" }).catch(() => null)) as {
              file?: string;
            } | null;
            if (shot?.file) shots.push(shot.file);
          }
          return ex.exec(c);
        },
      })
    : ex;
  try {
    if (r.url) await ex.exec({ cmd: "open", url: r.url });
    const { stepLedgerFor } = await import("./services.js");
    const result = await exploreWithAgent({
      explorer,
      llm,
      goal: r.goal,
      inputs: r.inputs,
      site: r.site,
      ledger: stepLedgerFor(settings),
      ...(r.secrets ? { secrets: r.secrets.names } : {}),
      maxSteps: r.maxSteps,
      ...(r.desktop === false ? { desktop: false } : {}),
      // Headed, the person does the captcha in the window and presses enter here.
      onHuman: async (reason) => {
        // A scripted run (`--json`) has no person at the terminal.
        if (!r.headed || r.json) return false;
        const { createInterface } = await import("node:readline/promises");
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          const a = await rl.question(`needs you: ${reason}\nwhen done press enter (q to stop) `);
          return a.trim().toLowerCase() !== "q";
        } finally {
          rl.close();
        }
      },
      onStep: (s) => {
        steps.push(s);
        writeJson();
        console.log(
          `${s.n}. ${s.step?.thought ?? "(unparsable reply)"}\n   ${s.step?.action.cmd ?? "-"} ${s.error ? `✗ ${s.error}` : "✓"}`,
        );
      },
    });
    if (r.json) {
      const last = (await ex.exec({ cmd: "screenshot" }).catch(() => null)) as {
        file?: string;
      } | null;
      if (last?.file) shots.push(last.file);
      writeJson(result);
    }
    console.log(`${result.achieved ? "achieved" : "not achieved"}: ${result.summary}`);
    console.log(`tokens in ${result.usage.inputTokens} out ${result.usage.outputTokens}`);
    const saved = (await ex.exec({ cmd: "save", name: r.save })) as { dir: string };
    console.log(`recording: ${saved.dir}  →  autobrowse compile ${r.save}`);
    return { achieved: result.achieved };
  } finally {
    await ex.exec({ cmd: "close" });
  }
}

/** The keys of `o` that are set, as an object: options into a record without the undefined ones. */
function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

function parseInputs(kvs: string[] | undefined): Record<string, string> {
  return Object.fromEntries(
    (kvs ?? []).map((kv) => {
      const i = kv.indexOf("=");
      return i < 0 ? [kv, ""] : [kv.slice(0, i), kv.slice(i + 1)];
    }),
  );
}

/** A recording name from free text: lowercase, dashes, starts with a letter. */
function slug(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
    .replace(/-$/, "");
  return /^[a-z]/.test(s) ? s : `r-${s}`;
}
