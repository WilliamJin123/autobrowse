/**
 * The Claude terminal beside the live view (designs/2026-12-01-agent-task.md §The terminal in the hub).
 * A `/term` socket per open panel: `tmux attach` in a pty, bytes out, keys in. The 2-line strip of a
 * bare pane comes from `tmux capture-pane`, with no pty.
 */
import { execFile } from "node:child_process";
import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { WebSocket } from "ws";

/** The task's tmux session: the tmux binary (absolute: a launchd PATH has no Homebrew) and the session name. */
export interface LiveTerm {
  tmux: string;
  name: string;
}

/** The part of node-pty's `IPty` used here. */
export interface Pty {
  onData(fn: (d: string) => void): unknown;
  onExit(fn: (e: { exitCode: number }) => void): unknown;
  write(d: string): void;
  resize(cols: number, rows: number): void;
  pause(): void;
  resume(): void;
  kill(): void;
}
export type PtySpawn = (
  file: string,
  args: string[],
  o: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> },
) => Pty;

let ptyLoad: Promise<PtySpawn | string> | null = null;
/** node-pty, on first use (optional dependency). Its prebuilt spawn-helper ships with no exec bit. Text: why not. */
export function loadPty(): Promise<PtySpawn | string> {
  ptyLoad ??= (async () => {
    try {
      const root = dirname(dirname(createRequire(import.meta.url).resolve("node-pty")));
      for (const dir of [
        join("prebuilds", `${process.platform}-${process.arch}`),
        "build/Release",
      ]) {
        const helper = join(root, dir, "spawn-helper");
        if (existsSync(helper) && !(statSync(helper).mode & 0o100)) chmodSync(helper, 0o755);
      }
      const pty = await import("node-pty");
      return (file, args, o) => pty.spawn(file, args, o);
    } catch (err) {
      ptyLoad = null;
      return `node-pty did not load: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}`;
    }
  })();
  return ptyLoad;
}

/** The viewer's terminal files, served from node_modules: path → package file, type. */
const ASSETS: Record<string, [string, string]> = {
  "/x/xterm.js": ["@xterm/xterm/lib/xterm.js", "text/javascript; charset=utf-8"],
  "/x/xterm.css": ["@xterm/xterm/css/xterm.css", "text/css; charset=utf-8"],
  "/x/fit.js": ["@xterm/addon-fit/lib/addon-fit.js", "text/javascript; charset=utf-8"],
};
const assetCache = new Map<string, Buffer | null>();
/** A terminal file for the viewer, or null (not ours, or not installed). */
export function termAsset(path: string): { body: Buffer; type: string } | null {
  const a = ASSETS[path];
  if (!a) return null;
  if (!assetCache.has(path)) {
    try {
      assetCache.set(path, readFileSync(createRequire(import.meta.url).resolve(a[0])));
    } catch {
      assetCache.set(path, null);
    }
  }
  const body = assetCache.get(path);
  return body ? { body, type: a[1] } : null;
}

/** A horizontal rule of Claude Code's input box (`────`, or the older `╭───`). */
const RULE = /^\s*[╭─]─{7,}/;
/** The input line under that rule. */
const PROMPT = /^\s*(❯|>|│\s*>)/;
/** A right-aligned notice over the box (`● high · /effort`): never Claude's words. */
const NOTICE = /^ {16,}\S/;
/** Claude's last 2 lines on a screen: above the input box, else the screen's last 2. */
export function stripLines(screen: string): string[] {
  const lines = screen.split("\n").map((l) => l.trimEnd());
  let end = lines.length;
  for (let i = lines.length - 1; i > 0; i--)
    if (PROMPT.test(lines[i] as string) && RULE.test(lines[i - 1] as string)) {
      end = i - 1;
      break;
    }
  return lines
    .slice(0, end)
    .filter((l) => l.trim() && !NOTICE.test(l) && !RULE.test(l))
    .slice(-2)
    .map((l) => l.trim());
}

/** `open` argv: a new Ghostty on the same session, opened behind the front app (`-g`). */
export const ghosttyArgv = (t: LiveTerm): string[] => [
  "-g",
  "-na",
  "Ghostty",
  "--args",
  "-e",
  t.tmux,
  "-u",
  "attach-session",
  "-t",
  `=${t.name}`,
];

/** The pty's env: no TMUX (a nested attach refuses), a UTF-8 locale (else tmux draws `_`). */
export function ptyEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env))
    if (v !== undefined && k !== "TMUX" && k !== "TMUX_PANE") out[k] = v;
  out.TERM = "xterm-256color";
  out.COLORTERM = "truecolor";
  if (!/utf-?8/i.test(out.LC_ALL ?? out.LC_CTYPE ?? out.LANG ?? "")) out.LANG = "en_US.UTF-8";
  return out;
}

/** Runs one tmux or open command: null when it worked, else its first error line. */
export type Run = (bin: string, args: string[]) => Promise<string | null>;
const run: Run = (bin, args) =>
  new Promise((ok) =>
    execFile(bin, args, { timeout: 5_000 }, (err, _out, errText) =>
      ok(err ? (String(errText).trim() || err.message).split("\n")[0] || "failed" : null),
    ),
  );
const capture = (t: LiveTerm): Promise<string | null> =>
  new Promise((ok) =>
    execFile(t.tmux, ["capture-pane", "-p", "-t", `=${t.name}:`], { timeout: 5_000 }, (err, out) =>
      ok(err ? null : String(out)),
    ),
  );

export interface TermDeps {
  /** To every viewer socket. */
  send(m: object): void;
  /** The app's clipboard (hub_mac writes the pasteboard). */
  clip(text: string): void;
  log(line: string): void;
  /** Tests: a fake pty, tmux and open. */
  spawn?: () => Promise<PtySpawn | string>;
  run?: Run;
  capture?: (t: LiveTerm) => Promise<string | null>;
  /** The strip's poll; 1 s. */
  pollMs?: number;
}

/** A socket's frames past this: the pty pauses until the viewer drains. */
const BACKLOG = 1_000_000;
const COLS = { min: 20, max: 500 };
const ROWS = { min: 5, max: 200 };
const clamp = (n: unknown, r: { min: number; max: number }) =>
  Math.max(r.min, Math.min(r.max, Math.round(Number(n)) || r.min));

/** The session's terminal: the state every viewer sees, the strip poll, one pty per `/term` socket. */
export function liveTerms(d: TermDeps) {
  const spawnPty = d.spawn ?? loadPty;
  const tmuxRun = d.run ?? run;
  const grab = d.capture ?? capture;
  let term: LiveTerm | null = null;
  let lines: string[] = [];
  let ended = false;
  let watchers = 0;
  let poll: NodeJS.Timeout | undefined;
  const socks = new Set<WebSocket>();
  /** What a viewer gets: no tmux path, no socket target. */
  const state = () => (term ? { name: term.name, ended } : null);

  const tick = async () => {
    const t = term;
    if (!t) return;
    const screen = await grab(t);
    if (term !== t) return;
    const next = screen === null ? [] : stripLines(screen);
    const gone = screen === null;
    if (gone !== ended) {
      ended = gone;
      d.send({ t: "term", term: state() });
    }
    if (JSON.stringify(next) !== JSON.stringify(lines)) {
      lines = next;
      d.send({ t: "term-line", lines });
    }
  };
  const polling = () => {
    clearInterval(poll);
    poll = undefined;
    if (!term || !watchers) return;
    void tick();
    poll = setInterval(() => void tick(), d.pollMs ?? 1_000);
    poll.unref();
  };

  /** One open panel: `tmux attach` in a pty from its first size; closes with the socket. */
  const accept = (ws: WebSocket) => {
    const t = term;
    if (!t) {
      ws.close(4404, "no terminal");
      return;
    }
    socks.add(ws);
    d.log(`terminal ${t.name}: panel open`);
    let pty: Pty | null = null;
    let starting = false;
    let gone = false;
    /** In tmux copy mode from a wheel: the next key leaves it first. */
    let scrolled = false;
    /** Keys and tmux commands, in order. */
    let chain: Promise<unknown> = Promise.resolve();
    const later = (fn: () => unknown) => {
      chain = chain.then(fn, fn);
    };
    const target = `=${t.name}:`;
    const json = (m: object) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    };
    /** One line per stage: a panel stuck on "Connecting" names where in the log. */
    const say = (what: string) => d.log(`terminal ${t.name}: ${what}`);
    const start = async (cols: number, rows: number) => {
      say(`size ${cols}x${rows}`);
      json({ t: "at", s: "tmux" });
      const spawn = await spawnPty();
      // a gone session: attach would print tmux's error on the panel
      const missing = await tmuxRun(t.tmux, ["has-session", "-t", `=${t.name}`]);
      if (gone) return;
      if (missing) {
        say(`no session: ${missing}`);
        ws.close(4000, "ended");
        return;
      }
      if (typeof spawn === "string") {
        say(spawn);
        json({ t: "err", why: spawn });
        ws.close(4500, "no pty");
        return;
      }
      try {
        pty = spawn(t.tmux, ["-u", "attach-session", "-t", `=${t.name}`], {
          name: "xterm-256color",
          cols,
          rows,
          cwd: process.env.HOME ?? "/",
          env: ptyEnv(process.env),
        });
      } catch (err) {
        say(`attach failed: ${err instanceof Error ? err.message : String(err)}`);
        json({ t: "err", why: `tmux attach: ${err instanceof Error ? err.message : String(err)}` });
        ws.close(4500, "no pty");
        return;
      }
      const p = pty;
      say("attach started");
      json({ t: "at", s: "attach" });
      let first = true;
      p.onData((s) => {
        if (ws.readyState !== ws.OPEN) return;
        if (first) {
          first = false;
          say("first bytes");
        }
        ws.send(Buffer.from(s, "utf8"));
        if (ws.bufferedAmount <= BACKLOG) return;
        p.pause();
        const wait = setInterval(() => {
          if (gone || ws.bufferedAmount < BACKLOG / 4) {
            clearInterval(wait);
            if (!gone) p.resume();
          }
        }, 50);
      });
      p.onExit((e) => {
        say(`attach exited ${e.exitCode}`);
        pty = null;
        if (!gone) ws.close(4000, "ended");
      });
    };
    ws.on("message", (raw, binary) => {
      if (binary) return;
      let m: { t?: unknown; [k: string]: unknown };
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m.t === "size") {
        const cols = clamp(m.c, COLS);
        const rows = clamp(m.r, ROWS);
        if (pty) pty.resize(cols, rows);
        else if (!starting) {
          starting = true;
          later(() => start(cols, rows));
        } else later(() => pty?.resize(cols, rows));
      } else if (m.t === "in" && typeof m.d === "string" && m.d) {
        const data = m.d;
        later(async () => {
          if (scrolled) {
            scrolled = false;
            await tmuxRun(t.tmux, ["send-keys", "-t", target, "-X", "cancel"]);
          }
          pty?.write(data);
        });
      } else if (m.t === "scroll" && typeof m.n === "number" && m.n) {
        const n = String(Math.min(200, Math.abs(Math.round(m.n))) || 1);
        // up: into copy mode (-e: back out at the bottom); down: only inside it
        if (m.n < 0) {
          scrolled = true;
          later(() =>
            tmuxRun(t.tmux, [
              "copy-mode",
              "-e",
              "-t",
              target,
              ";",
              "send-keys",
              "-t",
              target,
              "-X",
              "-N",
              n,
              "scroll-up",
            ]),
          );
        } else if (scrolled)
          later(() => tmuxRun(t.tmux, ["send-keys", "-t", target, "-X", "-N", n, "scroll-down"]));
      }
    });
    ws.on("close", () => {
      gone = true;
      socks.delete(ws);
      try {
        pty?.kill();
      } catch {
        // gone already
      }
      pty = null;
      // copy mode outlives the client: Ghostty or the next panel would open in it
      if (scrolled) later(() => tmuxRun(t.tmux, ["send-keys", "-t", target, "-X", "cancel"]));
    });
  };

  return {
    /** For `hello`: the terminal, its strip. */
    hello: () => ({ term: state(), termLines: lines }),
    /** Sets the session's terminal; null closes every panel. */
    set(next: LiveTerm | null) {
      if (next?.name === term?.name && next?.tmux === term?.tmux) return;
      term = next;
      lines = [];
      ended = false;
      for (const ws of socks) ws.close(4000, "ended");
      d.send({ t: "term", term: state() });
      d.send({ t: "term-line", lines });
      polling();
    },
    /** Viewer count: the strip polls only while one looks. */
    watchers(n: number) {
      const was = watchers > 0;
      watchers = n;
      if (was !== n > 0) polling();
    },
    accept,
    /** The panel's copy: the app's clipboard. */
    copy(text: unknown) {
      if (term && typeof text === "string" && text) d.clip(text.slice(0, 1_000_000));
    },
    /** Open in Ghostty: no pty needed, so it works from a failed panel too. */
    async ghostty(): Promise<{ ok: boolean; why?: string }> {
      if (!term) return { ok: false, why: "no terminal" };
      const why = await tmuxRun("/usr/bin/open", ghosttyArgv(term));
      if (why) d.log(`open in Ghostty: ${why}`);
      return why ? { ok: false, why } : { ok: true };
    },
    close() {
      term = null;
      clearInterval(poll);
      for (const ws of socks) ws.close(4000, "ended");
    },
  };
}
export type LiveTerms = ReturnType<typeof liveTerms>;
