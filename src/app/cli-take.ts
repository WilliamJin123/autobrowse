/**
 * `autobrowse take careers`: a headed Claude session pulls one run of a headed queue from wren's
 * door, works it in a live explore session, then `take finish` or `take release`
 * (wren designs/2026-12-03-headed-take.md). Pull only: no host pool lists the service.
 *   take careers                     register, claim one, open explore (live, held), print the run
 *   take release                     back to the headed queue, no failure counted
 *   take finish done|stopped "why"   the queue's own finish script, then the run ends on the door
 * A detached renewer holds the lease (every 15 s) until then; it closes the session on 409/403
 * or when the Claude session is gone, so the lease lapses and the next take gets it.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { Command } from "commander";
import { pidAlive } from "../explore/lease.js";
import type { Settings } from "./config.js";
import { type Call, doorHttp } from "./door-pull.js";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CAREERS = process.env.CAREERS_ROOT ?? join(REPO, "..", "careers");
const CAREERS_STATE =
  process.env.CAREERS_STATE ?? join(homedir(), ".local", "share", "internships");
// one entry per headed queue; careers only for now
const QUEUES = {
  careers: {
    service: "CareersHeaded",
    finish: [join(CAREERS, "jobs", "headed-finish.mjs")],
    cwd: CAREERS,
    // its own Chrome profiles: never an apply slot's (profiles-w<n>)
    profiles: join(CAREERS_STATE, "profiles-headed"),
  },
} as const;
type Queue = keyof typeof QUEUES;

const RENEW_MS = 15_000;
const stateFile = (q: Queue) => join(tmpdir(), "autobrowse", `take-${q}.json`);

interface Held {
  queue: Queue;
  id: string;
  attempt: number;
  port: number;
  renewer: number;
  input: Record<string, unknown>;
}

const read = (q: Queue): Held | null => {
  try {
    return JSON.parse(readFileSync(stateFile(q), "utf8")) as Held;
  } catch {
    return null;
  }
};

/** WREN_MAC_TOKEN: env, else wren's prod env file (as the host agent reads it). */
function macToken(): string {
  if (process.env.WREN_MAC_TOKEN) return process.env.WREN_MAC_TOKEN;
  const file = join(process.env.WREN_ROOT ?? join(REPO, "..", "wren"), "deploy", "prod.env");
  const t = parseEnv(readFileSync(file, "utf8")).WREN_MAC_TOKEN;
  if (!t) throw new Error(`${file} lacks WREN_MAC_TOKEN`);
  return t;
}

const queueOf = (s: string): Queue => {
  if (!(s in QUEUES))
    throw new Error(`take: no headed queue ${s} (${Object.keys(QUEUES).join(", ")})`);
  return s as Queue;
};

async function closeExplore(port: number, outcome?: "achieved" | "failed", why = "") {
  const { stopMain } = await import("../explore/stop.js");
  await stopMain([String(port), ...(outcome ? [outcome, why] : [])], { out: () => {} });
}

export function registerTakeCommands(program: Command, settings: Settings): void {
  const door = () => {
    if (!settings.deskDoorUrl) throw new Error("take: DESK_DOOR_URL is not set");
    return doorHttp(settings.deskDoorUrl, macToken());
  };
  const cli = (args: string[]) => [...process.execArgv, process.argv[1] as string, ...args];

  program
    .command("take <queue> [args...]")
    .description(
      'A headed Claude session works one run of a headed queue (careers): take careers | take release | take finish done|stopped "why"',
    )
    .action(async (what: string, args: string[]) => {
      if (what === "release") return release(queueOf(args[0] ?? "careers"));
      if (what === "finish") return finish(queueOf("careers"), args[0], args.slice(1).join(" "));
      if (what === "renew") return renewLoop(queueOf(args[0] ?? "careers"));
      return take(queueOf(what));
    });

  async function take(q: Queue) {
    const held = read(q);
    if (held && pidAlive(held.renewer))
      throw new Error(
        `take: run ${held.id} is open on port ${held.port}; finish or release it first`,
      );
    const cfg = QUEUES[q];
    const d = door();
    const reg = await d("/rt/register", {
      services: [{ name: cfg.service, handlers: [{ name: "run" }] }],
    });
    if (reg.status !== 200) throw new Error(`take: register ${reg.status} ${reg.text}`);
    const r = await d("/rt/claim", { services: [cfg.service], max: 1, waitMs: 0 });
    if (r.status !== 200) throw new Error(`take: claim ${r.status} ${r.text}`);
    const [c] = (JSON.parse(r.text) as { calls: Call[] }).calls;
    if (!c) return console.log(`take: the ${q} headed queue is empty`);
    const input = JSON.parse(Buffer.from(c.input, "base64").toString() || "{}") as Record<
      string,
      unknown
    >;
    // a session that does not open: the run goes back at once
    const giveBack = async (why: string) => {
      await d("/rt/release", { id: c.id, attempt: c.attempt });
      throw new Error(`take: ${why}; run ${c.id} released`);
    };
    mkdirSync(cfg.profiles, { recursive: true });
    const site = String(input.site || input.ats || q);
    const ex = spawnSync(
      process.execPath,
      cli([
        "explore",
        site,
        ...(input.link ? ["--url", String(input.link)] : []),
        "--live",
        "--hold",
        "--background",
      ]),
      { env: { ...process.env, PROFILES_DIR: cfg.profiles }, encoding: "utf8" },
    );
    const port = Number(/on port (\d+)/.exec(ex.stdout)?.[1] ?? 0);
    if (!port)
      return giveBack(`explore did not start: ${(ex.stderr || ex.stdout).trim().slice(-400)}`);
    writeFileSync(
      stateFile(q),
      JSON.stringify({ queue: q, id: c.id, attempt: c.attempt, port, renewer: 0, input }),
    );
    const renewer = spawn(process.execPath, cli(["take", "renew", q]), {
      detached: true,
      stdio: "ignore",
    });
    renewer.unref();
    writeFileSync(
      stateFile(q),
      JSON.stringify({ queue: q, id: c.id, attempt: c.attempt, port, renewer: renewer.pid, input }),
    );
    const { notes, ...rest } = input;
    console.log(
      `took ${cfg.service} run ${c.id} (attempt ${c.attempt}); explore ${site} on port ${port} (live view)`,
    );
    for (const [k, v] of Object.entries(rest))
      console.log(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
    if (notes) console.log(`notes:\n${String(notes)}`);
    console.log(
      `\ndrive it: autobrowse cmd '{"cmd":"aria"}' --port ${port}\nbank: node ${join(CAREERS, "tools/answer.mjs")} --bank "<question>" [${String(input.posting || "<posting key>")}]\nsave an answer: node ${join(CAREERS, "tools/answer.mjs")} <posting key> --question "..." --text "..."\nend: autobrowse take finish done|stopped "<why>"   or   autobrowse take release`,
    );
  }

  async function renewLoop(q: Queue) {
    const me = read(q);
    if (!me) return;
    const claude = Number(process.env.CLAUDE_PID);
    const d = door();
    const end = async () => {
      await closeExplore(me.port);
      if (read(q)?.id === me.id) rmSync(stateFile(q), { force: true });
      process.exit(0);
    };
    for (;;) {
      await new Promise((r) => setTimeout(r, RENEW_MS));
      if (read(q)?.id !== me.id) process.exit(0); // released or finished
      // the Claude session is gone: stop renewing, the lease lapses
      if (Number.isInteger(claude) && claude > 1 && !pidAlive(claude)) await end();
      const r = await d("/rt/renew", { id: me.id, attempt: me.attempt }).catch(() => null);
      if (r && (r.status === 409 || r.status === 403)) await end();
    }
  }

  function stopRenewer(h: Held) {
    try {
      if (h.renewer) process.kill(h.renewer, "SIGTERM");
    } catch {}
  }

  async function release(q: Queue) {
    const h = read(q);
    if (!h) return console.log("take: nothing open");
    stopRenewer(h);
    const r = await door()("/rt/release", { id: h.id, attempt: h.attempt });
    await closeExplore(h.port);
    rmSync(stateFile(q), { force: true });
    console.log(
      r.status === 200
        ? `released run ${h.id}: back in the headed queue`
        : `release ${r.status}: the lease was already lost (${r.text})`,
    );
  }

  async function finish(q: Queue, outcome: string | undefined, why: string) {
    if (outcome !== "done" && outcome !== "stopped")
      throw new Error('usage: take finish done|stopped "why"');
    if (!why.trim()) throw new Error("take finish: say why");
    const h = read(q);
    if (!h) throw new Error("take: nothing open");
    const d = door();
    // lease first: a lost run writes nothing
    const lease = await d("/rt/renew", { id: h.id, attempt: h.attempt });
    if (lease.status !== 200) {
      stopRenewer(h);
      await closeExplore(h.port);
      rmSync(stateFile(q), { force: true });
      throw new Error(`take finish: lease lost (${lease.status}); nothing written`);
    }
    const cfg = QUEUES[q];
    const run = spawnSync(
      process.execPath,
      [
        ...cfg.finish,
        "--input",
        JSON.stringify({ ...h.input, outcome, why, run: h.id, attempt: h.attempt }),
      ],
      { cwd: cfg.cwd, encoding: "utf8" },
    );
    process.stdout.write(run.stdout);
    // the take stays open: fix and finish again, or release
    if (run.status !== 0)
      throw new Error(
        `take finish: ${cfg.finish.at(-1)} exited ${run.status}: ${run.stderr.trim().slice(-600)}`,
      );
    const line = run.stdout.trim().split("\n").at(-1) ?? "";
    stopRenewer(h);
    const value = Buffer.from(JSON.stringify({ outcome, why, line })).toString("base64");
    const f = await d("/rt/finish", { id: h.id, attempt: h.attempt, value });
    await closeExplore(h.port, outcome === "done" ? "achieved" : "failed", why);
    rmSync(stateFile(q), { force: true });
    console.log(
      f.status === 200 ? `finished run ${h.id}: ${outcome}` : `door finish ${f.status}: ${f.text}`,
    );
  }
}
