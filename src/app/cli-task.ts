/** `autobrowse task`: the real parts behind `runTask` (task.ts): tmux, the claude CLI, the explore session. */
import { spawnSync } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { Command } from "commander";
import type { SecretValues } from "../auth/signup.js";
import { exitAfterBrowsers } from "../browser/close-on-signal.js";
import type { Command as ExploreCommand } from "../explore/commands.js";
import type { ExploreOptions, Explorer } from "../explore/server.js";
import { expandHome } from "../google/auth.js";
import type { Settings } from "./config.js";
import {
  exitOf,
  launcherOf,
  runTask,
  sq,
  type Task,
  type TaskBrowser,
  type TaskEnd,
  type Tmux,
} from "./task.js";
import { JOURNAL, journalOf, restore, restorePlan, SENDS } from "./task-resume.js";

/** The first executable `name` on the PATH, else in `extra` (a launchd PATH is short). */
export function which(
  name: string,
  extra: string[] = [],
  path = process.env.PATH ?? "",
): string | null {
  for (const dir of [...path.split(delimiter).filter(Boolean), ...extra]) {
    const f = join(dir, name);
    try {
      accessSync(f, constants.X_OK);
      return f;
    } catch {
      // not here
    }
  }
  return null;
}

export function tmuxAt(bin: string): Tmux {
  const t = (args: string[]) => spawnSync(bin, args, { encoding: "utf8" });
  return {
    has: (n) => t(["has-session", "-t", `=${n}`]).status === 0,
    start(n, cwd, script) {
      const r = t([
        "new-session",
        "-d",
        "-s",
        n,
        "-x",
        "200",
        "-y",
        "50",
        "-c",
        cwd,
        `sh ${sq(script)}`,
      ]);
      if (r.status !== 0) throw new Error(`tmux new-session: ${r.stderr.trim()}`);
      // the hub's panel and Ghostty show Claude only; the panel's header names the session. Target "=name:": tmux 3.8 refuses "=name" here
      t(["set-option", "-t", `=${n}:`, "status", "off"]);
      // the task child that owns it: a SIGKILLed child's session is swept by the next task
      t(["set-option", "-t", `=${n}:`, "@owner", String(process.pid)]);
    },
    owned() {
      const r = t(["list-sessions", "-F", "#{session_name} #{@owner}"]);
      return (r.status === 0 ? r.stdout : "")
        .split("\n")
        .map((l) => l.trim().split(" "))
        .filter(([n]) => n?.startsWith("task-"))
        .map(([name, owner]) => ({ name: name as string, owner: Number(owner) || null }));
    },
    kill: (n) => void t(["kill-session", "-t", `=${n}`]),
    capture: (n) => t(["capture-pane", "-p", "-t", `=${n}:`]).stdout ?? "",
    keys: (n, keys, literal) =>
      void t(["send-keys", "-t", `=${n}:`, ...(literal ? ["-l"] : []), ...keys]),
  };
}

export interface TaskWiring {
  /** The explore opener with the live view (headless, never takes the front). */
  open(
    site: string,
    port: number,
    extra: Pick<
      ExploreOptions,
      | "tokenFile"
      | "journalFile"
      | "once"
      | "idleMinutes"
      | "owner"
      | "allowHosts"
      | "secrets"
      | "secretHosts"
    > & {
      signIn?: boolean;
    },
  ): Promise<Explorer>;
  /** `place` secrets as `explore` gives them: the site's stored login, codes from an inbox. */
  secrets(
    site: string,
    o: { url?: string; codes?: string; signup?: string },
  ): Promise<{ secrets?: SecretValues; secretHosts?: (host: string, secret: string) => boolean }>;
}

/** Hosts a domain list lets the top frame load: the domain and its subdomains. */
export const hostsOf =
  (domains: string[]) =>
  (host: string): boolean =>
    domains.some((d) => host === d || host.endsWith(`.${d}`));

/** `tools.signup`: a site with another address's login already stored signs in with that one. */
export async function taskSecrets(w: TaskWiring, site: string, t: Task) {
  const base = {
    ...(t.url ? { url: t.url } : {}),
    ...(t.tools.codes ? { codes: t.tools.codes } : {}),
  };
  if (!t.tools.signup) return w.secrets(site, base);
  try {
    return await w.secrets(site, { ...base, signup: t.tools.signup });
  } catch (err) {
    if (!/already has a stored credential/.test(String(err))) throw err;
    return w.secrets(site, base);
  }
}

async function openBrowser(
  w: TaskWiring,
  site: string,
  t: Task,
  memDir: string,
  tmuxBin: string | null,
): Promise<TaskBrowser> {
  const { claimPort } = await import("../share/ports.js");
  const { tokenFileFor } = await import("../explore/server.js");
  const { fileSendJournal } = await import("../sites/send-journal.js");
  const port = await claimPort();
  // a retry: the page the last run ended on, and the fields filled there since its screen changed
  const plan = restorePlan(journalOf(memDir));
  const ex = await w.open(site, port, {
    tokenFile: tokenFileFor(port),
    journalFile: join(memDir, JOURNAL),
    ...(t.retry === "once" ? { once: fileSendJournal(join(memDir, SENDS)) } : {}),
    // the task child owns the life of the session, not an idle clock or a Claude pid
    idleMinutes: 0,
    owner: {},
    signIn: t.tools.signIn,
    ...(t.tools.allowDomains.length ? { allowHosts: hostsOf(t.tools.allowDomains) } : {}),
    ...(await taskSecrets(w, site, t)),
  });
  let closed = false;
  void ex.done.then(() => {
    closed = true;
  });
  const go = (url: string) =>
    ex.exec({ cmd: "open", url }).then(
      () => true,
      (err) => {
        console.error(`open ${url}: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      },
    );
  const back = plan.url && /^https?:/.test(plan.url) ? plan.url : null;
  const resumed = back !== null && (await go(back));
  if (!resumed && t.url) await go(t.url);
  const restored =
    resumed && plan.cmds.length ? await restore(plan, (c) => ex.exec(c as ExploreCommand)) : null;
  return {
    port: ex.port,
    ...(resumed ? { resumed: { url: back, restored } } : {}),
    humanAsk: () => ex.humanAsk(),
    terminal: (name) => ex.terminal(name && tmuxBin ? { tmux: tmuxBin, name } : null),
    closed: () => closed,
    async close() {
      if (closed) return;
      // the journal stays in the memory dir: the next run resumes it
      await ex.exec({ cmd: "close", keep: true }).catch(() => undefined);
      await Promise.race([ex.done, new Promise((r) => setTimeout(r, 15_000).unref())]);
    },
  };
}

export function registerTaskCommand(program: Command, settings: Settings, w: TaskWiring): void {
  program
    .command("task")
    .description(
      "One goal (JSON on stdin) done by a Claude Code session in tmux (task-<id>) on a live-view browser; the last line is wren:result",
    )
    .option("--site <site>", "the site profile (default: JOB_KEY, else scratch-<id>)")
    .option(
      "--timeout-min <n>",
      "the host's timeout for this job: zod and the run's end are held to it (default: TASK_TIMEOUT_MIN, else 60)",
    )
    .action(async (o: { site?: string; timeoutMin?: string }) => {
      const env = process.env;
      const timeoutMin = Number(o.timeoutMin ?? env.TASK_TIMEOUT_MIN ?? 60);
      const say = (end: TaskEnd, id: string | null) => {
        const { code, lines } = exitOf(end, id);
        // a Chrome still open closes first: a killed one leaves its 2 GB app copy
        process.stdout.write(`${lines.join("\n")}\n`, () => void exitAfterBrowsers(code));
      };
      if (!Number.isFinite(timeoutMin) || timeoutMin <= 5)
        return say(
          { kind: "fail", fingerprint: "task input invalid", why: "--timeout-min must be over 5" },
          null,
        );
      if (o.site && env.JOB_KEY && o.site !== env.JOB_KEY)
        return say(
          {
            kind: "fail",
            fingerprint: "task site mismatch",
            why: `--site ${o.site} but JOB_KEY ${env.JOB_KEY}`,
          },
          null,
        );
      const tmuxBin = which("tmux", ["/opt/homebrew/bin", "/usr/local/bin"]);
      const claude = which("claude", [
        join(homedir(), ".local", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
      ]);
      const { admit, browsersNow, memoryNow, profileBusyOf } = await import(
        "../browser/browsers.js"
      );
      const { skillDir } = await import("../skills-pack.js");
      const egress = (await import("./services-browser.js")).egressFor(settings);
      const artifacts = expandHome(settings.artifactsDir);
      const { id, end } = await runTask(readFileSync(0, "utf8"), {
        env,
        root: join(artifacts, "tasks"),
        resumeRoot: join(artifacts, "task-resume"),
        tmux: tmuxBin ? tmuxAt(tmuxBin) : null,
        claude,
        timeoutMin,
        site: o.site ?? env.JOB_KEY ?? null,
        cli: {
          node: process.execPath,
          args: [...process.execArgv, process.argv[1] as string],
          cwd: process.cwd(),
          launcher: launcherOf(process.argv[1] as string),
        },
        skill: join(skillDir(), "explore.md"),
        now: Date.now,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        async memoryStop() {
          const mem = admit(await browsersNow(expandHome(settings.profilesDir)), memoryNow());
          return mem?.stop ? mem.text : null;
        },
        open: ({ site, task, memDir }) => openBrowser(w, site, task, memDir, tmuxBin),
        busy: (err) => profileBusyOf(err) !== null,
        moved: (site, since) => egress.movedSince(site, since),
        onStop(fn) {
          for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
            process.once(sig, () => {
              fn();
              void exitAfterBrowsers(128 + (sig === "SIGTERM" ? 15 : sig === "SIGINT" ? 2 : 1));
            });
        },
        log: (l) => console.error(l),
      });
      say(end, id);
    });
}
