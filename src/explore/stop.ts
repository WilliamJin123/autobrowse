/**
 * `autobrowse stop`: the one way an agent ends an explore session (designs/2026-11-05-explore-stop.md).
 * Node builtins only: `bin/autobrowse stop` runs this file alone, ~0.1 s.
 *
 *   autobrowse stop [port|site] [achieved|failed] [why]   verdict, then close browser and socket
 *   autobrowse stop --hook                                Claude Code's SubagentStop hook (JSON on stdin)
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readJournal, tokenFileFor } from "./journal.js";
import { pidAlive } from "./lease.js";

/** `explore-<port>.json` beside the token file (`ExploreInfo` in `server.ts`). */
export interface OpenSession {
  port: number;
  pid: number;
  site: string;
  held: boolean;
  startedAt: string;
  /** Its journal file. */
  journal?: string;
  /** The Claude Code session that started it. */
  session?: string;
}

/** Live explore sessions, by port. */
export function openSessions(
  dir = join(tmpdir(), "autobrowse"),
  isAlive = pidAlive,
): OpenSession[] {
  const out: OpenSession[] = [];
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    if (!/^explore-\d+\.json$/.test(name)) continue;
    try {
      const info = JSON.parse(readFileSync(join(dir, name), "utf8")) as OpenSession;
      if (isAlive(info.pid)) out.push(info);
    } catch {
      // half-written or gone: not a session
    }
  }
  return out.sort((a, b) => a.port - b.port);
}

/** A dead session's token and info files; its journal stays (the next start resumes). True = dropped. */
export function dropDeadFiles(
  port: number,
  dir = join(tmpdir(), "autobrowse"),
  isAlive = pidAlive,
): boolean {
  const info = join(dir, `explore-${port}.json`);
  const token = join(dir, `explore-${port}.token`);
  let pid = 0;
  try {
    pid = (JSON.parse(readFileSync(info, "utf8")) as OpenSession).pid;
  } catch {
    // no info: a token alone is a leftover too
  }
  if (pid && isAlive(pid)) return false;
  if (!existsSync(info) && !existsSync(token)) return false;
  rmSync(info, { force: true });
  rmSync(token, { force: true });
  return true;
}

/** This Claude session's open sessions; outside Claude Code, every open one. */
export function mySessions(
  me = process.env.CLAUDE_CODE_SESSION_ID,
  sessions = openSessions(),
): OpenSession[] {
  return me ? sessions.filter((s) => s.session === me) : sessions;
}

/** No port named: the caller's one open session; `site`: the one of them on that site. */
export function minePort(me?: string, sessions?: OpenSession[], site?: string): number {
  const mine = mySessions(me, sessions).filter((s) => !site || s.site === site);
  if (mine.length === 1) return (mine[0] as OpenSession).port;
  if (mine.length === 0)
    throw new Error(
      `no explore session of yours is open${site ? ` on "${site}"` : ""}: start one, or name its port (--port N)`,
    );
  throw new Error(
    `${mine.length} sessions open: name one\n${mine.map((s) => `  --port ${s.port}   # ${s.site}`).join("\n")}`,
  );
}

const STARTS = /start\.sh|autobrowse\b[^\n|;&]*\bexplore\b/;
/** `start.sh` prints `port N`; `explore --background` prints `exploring <site> on port N`. */
const STARTED = /^(?:exploring \S+ on )?port (\d+)$/m;

type Block = { type?: string; id?: string; name?: string; tool_use_id?: string } & Record<
  string,
  unknown
>;

const textOf = (v: unknown): string =>
  typeof v === "string"
    ? v
    : Array.isArray(v)
      ? v.map((x) => textOf((x as { text?: unknown }).text ?? "")).join("\n")
      : "";

/**
 * The ports an agent's transcript (Claude Code jsonl) started, each with when its last start
 * answered. A start that found the port open (`port N already open`) is someone else's session:
 * not listed.
 */
export function portsStartedIn(transcript: string): Map<number, string | null> {
  const starts = new Set<string>();
  const ports = new Map<number, string | null>();
  for (const line of transcript.split("\n")) {
    if (!line.includes("tool_use") && !line.includes("tool_result")) continue;
    let blocks: Block[];
    let at: string | null;
    try {
      const row = JSON.parse(line) as { timestamp?: string; message?: { content?: unknown } };
      const content = row.message?.content;
      blocks = Array.isArray(content) ? (content as Block[]) : [];
      at = row.timestamp ?? null;
    } catch {
      continue;
    }
    for (const b of blocks) {
      if (b.type === "tool_use" && b.name === "Bash" && b.id) {
        if (STARTS.test(String((b.input as { command?: unknown })?.command ?? "")))
          starts.add(b.id);
      } else if (b.type === "tool_result" && b.tool_use_id && starts.has(b.tool_use_id)) {
        const m = STARTED.exec(textOf(b.content));
        if (m) ports.set(Number(m[1]), at);
      }
    }
  }
  return ports;
}

export type Post = (
  port: number,
  body: object,
  waitMs?: number,
) => Promise<{ ok: boolean; body: string }>;

/** One command to a session; a session that is gone answers `ok: false`. */
export const post: Post = async (port, body, waitMs = 60_000) => {
  const tokenFile = tokenFileFor(port);
  if (!existsSync(tokenFile)) return { ok: false, body: "" };
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${readFileSync(tokenFile, "utf8").trim()}`,
        "x-claude-session": process.env.CLAUDE_CODE_SESSION_ID ?? "",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(waitMs),
    });
    return { ok: res.ok, body: await res.text() };
  } catch {
    return { ok: false, body: "" };
  }
};

function childPids(pid: number): number[] {
  try {
    return execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" })
      .split("\n")
      .map(Number)
      .filter((n) => n > 0);
  } catch {
    return []; // no child
  }
}

/** How a session's process left: on its own, or by our signal. */
export type Ended = "exited" | "SIGTERM" | "SIGKILL";

/**
 * Waits `waitMs` for a session's process to leave, then makes it: SIGTERM, and SIGKILL 5 s later.
 * A process that answers no close still holds its browser and profile (WA-1118: a blocked one
 * held both 15 minutes while `stop` said "already closed"). A killed driver's browser quits on
 * its own when the pipe closes, and so removes its app copy (WA-1218: a signal leaves one).
 * A browser still up 5 s later gets a SIGTERM.
 */
export async function endProcess(
  pid: number,
  waitMs: number,
  deps: {
    alive?: (pid: number) => boolean;
    kill?: (pid: number, signal: string) => void;
    children?: (pid: number) => number[];
    childWaitMs?: number;
  } = {},
): Promise<Ended> {
  const alive = deps.alive ?? pidAlive;
  const kill =
    deps.kill ??
    ((p: number, signal: string) => {
      try {
        process.kill(p, signal);
      } catch {
        // gone between the check and the signal
      }
    });
  const gone = async (ms: number): Promise<boolean> => {
    const until = Date.now() + ms;
    while (alive(pid)) {
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
    return true;
  };
  if (await gone(waitMs)) return "exited";
  kill(pid, "SIGTERM");
  if (await gone(5_000)) return "SIGTERM";
  const children = (deps.children ?? childPids)(pid);
  kill(pid, "SIGKILL");
  let left = children;
  const until = Date.now() + (deps.childWaitMs ?? 5_000);
  while (left.length && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    left = left.filter((c) => alive(c));
  }
  for (const c of left) kill(c, "SIGTERM");
  return "SIGKILL";
}

/** The process's exit after its close answered: it saves the run and closes the browser first. */
export const CLOSE_WAIT_MS = 30_000;

/** The verdict waits behind a running command this long; then the close takes it along. */
const VERDICT_MS = 10_000;

/** A close that carries the verdict: the page and the panel each get 5 s of it. */
const VERDICT_CLOSE_MS = 20_000;

/** A killed session's verdict, noted in the journal it left. False: no journal to note it in. */
function noteVerdict(s: OpenSession, outcome: string, summary: string): boolean {
  if (!s.journal || !existsSync(s.journal)) return false;
  const last = readJournal(s.journal).at(-1);
  const text = `done ${outcome}${summary ? `: ${summary}` : ""}`;
  const row = { kind: "note", t: (last?.t ?? 0) + 1, url: last?.url ?? "", text };
  // the kill may have cut the last line: this one starts on its own
  appendFileSync(s.journal, `\n${JSON.stringify(row)}\n`);
  return true;
}

/** What Claude Code gives a SubagentStop hook. */
export interface AgentEnded {
  agent_type?: string;
  agent_transcript_path?: string;
}

/**
 * Closes the sessions an ended agent started and left open. Left alone: a held session, a paused
 * one (it waits on a person), and one that started after the agent's own start answered (the
 * port was closed and taken by another). The journal stays, so a later start on the port
 * resumes the run.
 */
export async function closeLeftBy(
  ended: AgentEnded,
  deps: { sessions?: OpenSession[]; transcript?: string; send?: Post } = {},
): Promise<number[]> {
  const path = (ended.agent_transcript_path ?? "").replace(/^~(?=\/)/, homedir());
  const transcript =
    deps.transcript ?? (path && existsSync(path) ? readFileSync(path, "utf8") : "");
  const started = portsStartedIn(transcript);
  const closed: number[] = [];
  for (const s of deps.sessions ?? openSessions()) {
    if (!started.has(s.port) || s.held) continue;
    const answered = started.get(s.port);
    if (answered && Date.parse(s.startedAt) > Date.parse(answered)) continue;
    const res = await (deps.send ?? post)(s.port, {
      cmd: "close",
      keep: true,
      unlessPaused: true,
      why: `its agent ended with no stop (${ended.agent_type || "subagent"})`,
    });
    if (res.ok && !/"paused":true/.test(res.body)) closed.push(s.port);
  }
  return closed;
}

const OUTCOMES = new Set(["achieved", "failed"]);
const USAGE = 'usage: autobrowse stop [port|site] [achieved|failed] ["why"]';

/** Exit code. `out` gets what a person or an agent reads. */
export async function stopMain(
  argv: string[],
  deps: {
    out?: (line: string) => void;
    send?: Post;
    sessions?: () => OpenSession[];
    session?: string;
    stdin?: () => Promise<string>;
    end?: (pid: number, waitMs: number) => Promise<Ended>;
    drop?: (port: number) => boolean;
  } = {},
): Promise<number> {
  const out = deps.out ?? ((line: string) => console.log(line));
  const send = deps.send ?? post;
  if (argv[0] === "--hook") {
    // A hook never fails its agent: any error is a session the lease closes later.
    try {
      const raw = await (deps.stdin ?? (async () => readFileSync(0, "utf8")))();
      await closeLeftBy(JSON.parse(raw) as AgentEnded, {
        ...(deps.sessions ? { sessions: deps.sessions() } : {}),
        send,
      });
    } catch {
      // nothing to say
    }
    return 0;
  }
  const args = [...argv];
  let port = /^\d+$/.test(args[0] ?? "") ? Number(args.shift()) : null;
  if (port === null && args[0] && !OUTCOMES.has(args[0])) {
    const on = mySessions(deps.session, (deps.sessions ?? openSessions)()).filter(
      (s) => s.site === args[0],
    );
    if (on.length === 1) {
      port = (on[0] as OpenSession).port;
      args.shift();
    }
  }
  const outcome = args.shift();
  const summary = args.join(" ").trim();
  if (outcome !== undefined && !OUTCOMES.has(outcome)) {
    out(USAGE);
    return 2;
  }
  if (port === null) {
    const mine = mySessions(deps.session, (deps.sessions ?? openSessions)());
    if (mine.length === 0) {
      out("no explore session of yours is open");
      return 0;
    }
    if (mine.length > 1) {
      out(`${mine.length} sessions open: name one`);
      for (const s of mine) out(`  autobrowse stop ${s.port}   # ${s.site}`);
      return 2;
    }
    port = (mine[0] as OpenSession).port;
  }
  const live = (deps.sessions ?? openSessions)().find((s) => s.port === port) ?? null;
  const end = deps.end ?? endProcess;
  let res: { ok: boolean; body: string } | null = null;
  /** The session took the verdict on its own, before any close. */
  let told = false;
  if (outcome) {
    const verdict = { outcome, ...(summary ? { summary: summary.slice(0, 500) } : {}) };
    const said = await send(port, { cmd: "done", ...verdict }, VERDICT_MS);
    // a Pause the person ended with a note, or never ended, answers without running it
    told = said.ok && !/^\{"(?:ran":false|ok":false,"held)/.test(said.body);
    if (!told && said.body) out(said.body);
    // No answer: a long command or a Pause holds it back. A close waits behind neither.
    if (said.ok ? !told : !said.body)
      res = await send(port, { cmd: "close", ...verdict }, VERDICT_CLOSE_MS);
  }
  res ??= await send(port, { cmd: "close" });
  if (!res.ok && !res.body) {
    if (!live) {
      // a dead server's token makes state.sh list the port as taken
      const dropped = (deps.drop ?? dropDeadFiles)(port);
      out(
        `no explore session on ${port}: already closed${dropped ? " (its leftover files removed)" : ""}`,
      );
      return 0;
    }
    const how = await end(live.pid, 0);
    const kept = !!outcome && noteVerdict(live, outcome, summary);
    out(
      how === "exited"
        ? `closed explore ${port}`
        : `explore ${port} (pid ${live.pid}) did not answer: ended by ${how}${kept ? ", its verdict noted in its journal" : outcome ? ", its verdict not saved" : ""}. Its journal stays: the next session on ${port} resumes`,
    );
    return 0;
  }
  if (!res.ok) {
    out(res.body);
    return 1;
  }
  // The answer comes before the browser closes: back only when the process is gone.
  const how = live ? await end(live.pid, CLOSE_WAIT_MS) : "exited";
  // a session on older code closes and drops the verdict a close carries
  const unsaid = !told && /"verdict":false/.test(res.body);
  out(
    `closed explore ${port}${unsaid ? " (no verdict: the run counts as unknown)" : outcome ? ` (${outcome})` : ""}${how === "exited" ? "" : ` (pid ${live?.pid} did not leave in ${CLOSE_WAIT_MS / 1000} s: ended by ${how})`}`,
  );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exit(await stopMain(process.argv.slice(2)));
