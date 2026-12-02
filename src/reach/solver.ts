/**
 * The `solve` rung's tools: the offline challenge solver (challenge/solve.mjs, compiled by
 * scripts/build-solver.sh) and a cookie jar for one climb.
 *
 * The solver is a separate process with no file, env or network rights (Deno permissions), so a
 * page script that escapes happy-dom still reaches nothing. Never run page scripts in this process.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** One request a wall page's scripts made. */
export interface Call {
  method: string;
  url: string;
  body?: string;
  type?: string;
}

/**
 * What a wall page's scripts would send: same-site POSTs made in place (`calls`, Akamai's
 * `/_sec/verify`), then a navigation (`method` + `url`); no navigation means a reload.
 */
export interface Step {
  calls?: Call[];
  method?: string;
  url?: string;
  body?: string;
  type?: string;
  /** `document.cookie` as the scripts left it. */
  cookie?: string;
}

/** Runs a page's scripts offline; null: no navigation, a crash or time up. */
export type Solver = (page: { url: string; html: string }) => Promise<Step | null>;

/** The solver waits 5 s for a navigation; past this the process is killed (`while(true)`). */
export const SOLVE_KILL_MS = 10_000;
/** Each run holds up to ~300 MB (heap cap 256 MB). */
const AT_ONCE = 2;

export const solverPath = (): string =>
  process.env.AUTOBROWSE_SOLVER ?? join(homedir(), ".cache", "autobrowse", "solve");

let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(run: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await run();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const strings = (v: unknown, keys: string[]) =>
  keys.every((k) => {
    const x = (v as Record<string, unknown>)[k];
    return x === undefined || typeof x === "string";
  });
const isCall = (v: unknown): v is Call =>
  !!v &&
  typeof (v as Call).method === "string" &&
  typeof (v as Call).url === "string" &&
  strings(v, ["body", "type"]);
/** A step with something to send: a navigation, or calls. */
const isStep = (v: unknown): v is Step => {
  if (!v || typeof v !== "object") return false;
  const s = v as Step;
  if (!strings(s, ["method", "url", "body", "type", "cookie"])) return false;
  if (s.calls !== undefined && !(Array.isArray(s.calls) && s.calls.every(isCall))) return false;
  return (!!s.method && !!s.url) || !!s.calls?.length;
};

/** The solver at `path`, or null when it is not built (the ladder steps over `solve`). */
export function solverAt(path: string = solverPath(), killMs = SOLVE_KILL_MS): Solver | null {
  if (!existsSync(path)) return null;
  return (page) =>
    slot(
      () =>
        new Promise<Step | null>((resolve) => {
          // own process group: time up kills the solver and anything it started
          const child = spawn(path, [], { stdio: ["pipe", "pipe", "ignore"], detached: true });
          let out = "";
          let done = false;
          const finish = (step: Step | null) => {
            if (done) return;
            done = true;
            clearTimeout(kill);
            resolve(step);
          };
          const kill = setTimeout(() => {
            try {
              if (child.pid) process.kill(-child.pid, "SIGKILL");
            } catch {
              child.kill("SIGKILL");
            }
            finish(null);
          }, killMs);
          child.stdout.setEncoding("utf8");
          child.stdout.on("data", (d: string) => {
            if (out.length < 1_000_000) out += d;
          });
          child.on("error", () => finish(null));
          child.on("close", () => {
            try {
              const step: unknown = JSON.parse(out);
              finish(isStep(step) ? step : null);
            } catch {
              finish(null);
            }
          });
          child.stdin.on("error", () => {});
          child.stdin.end(JSON.stringify(page));
        }),
    );
}

/**
 * Cookies for one climb, by host: lives seconds, so path, expiry and flags are not kept. The
 * shape `impit` takes as `cookieJar`.
 */
export class CookieJar {
  private readonly byHost = new Map<string, Map<string, string>>();

  /** One `Set-Cookie` line, or `name=value` pairs from `document.cookie` (`;`-joined). */
  setCookie(line: string, url: string): void {
    const host = new URL(url).hostname;
    const jar = this.byHost.get(host) ?? new Map<string, string>();
    this.byHost.set(host, jar);
    const [pair = ""] = line.split(";");
    const at = pair.indexOf("=");
    if (at <= 0) return;
    jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }

  /** Each `name=value` of `document.cookie` (one string, `; `-joined). */
  setPairs(pairs: string, url: string): void {
    for (const p of pairs.split(";")) this.setCookie(p, url);
  }

  getCookieString(url: string): string {
    const jar = this.byHost.get(new URL(url).hostname);
    return jar ? [...jar].map(([k, v]) => `${k}=${v}`).join("; ") : "";
  }
}
