/**
 * Bring back (designs/2026-11-25-live-view.md): an explore session the person moved to Chrome
 * (⌘⇧O) comes back to the live view on its port. Chrome quits on SIGTERM and saves its tabs;
 * the moved server closes with its journal kept; the same command line starts live again with
 * those tabs and Chrome's session cookies (`--restore-last-session`). Page memory is lost.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSavedTabs } from "../browser/saved-tabs.js";
import type { ExploreInfo } from "./server.js";
import { endProcess, type Post, post } from "./stop.js";

/** What `explore --restore <file>` reads. */
export interface RestoreFile {
  tabs: string[];
  active: number;
}

/** bring-back's file, read once and removed; a bad one opens no tabs. */
export function readRestore(file: string): RestoreFile {
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as RestoreFile;
    const tabs = Array.isArray(r.tabs) ? r.tabs.filter((u) => typeof u === "string") : [];
    const active =
      Number.isInteger(r.active) && r.active >= 0 && r.active < tabs.length ? r.active : 0;
    return { tabs, active };
  } catch {
    return { tabs: [], active: 0 };
  } finally {
    rmSync(file, { force: true });
  }
}

/** Flags the rerun drops: it is live, on its own port, and opens the saved tabs. */
const DROP_VALUE = new Set(["--url", "--port", "--new-password", "--restore"]);
const DROP_FLAG = new Set(["--background", "--fresh", "--live", "--headed"]);

/**
 * The moved session's command line, rerun: live, on `port`, the tabs from `restore`.
 * `--new-password` goes: its password is stored, and a second mint refuses.
 */
export function backArgv(argv: string[], port: number, restore: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const name = a.split("=")[0] as string;
    if (DROP_FLAG.has(name)) continue;
    if (DROP_VALUE.has(name)) {
      if (!a.includes("=")) i++;
      continue;
    }
    // optional value: the next word, unless it is a flag
    if (name === "--window") {
      if (!a.includes("=") && argv[i + 1] !== undefined && !argv[i + 1]?.startsWith("-")) i++;
      continue;
    }
    out.push(a);
  }
  return [...out, "--live", "--port", String(port), "--restore", restore];
}

/** Chrome's browser process on this profile: an exact `--user-data-dir`, no `--type=` (a helper). */
export function chromeOn(profileDir: string, ps: () => string = psAll): number[] {
  const flag = `--user-data-dir=${profileDir}`;
  return ps()
    .split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .filter(([, , cmd]) => {
      const c = cmd as string;
      const at = c.indexOf(flag);
      if (at < 0 || / --type=/.test(c)) return false;
      const after = c[at + flag.length];
      return after === undefined || after === " ";
    })
    .map(([, pid]) => Number(pid));
}

const psAll = () => execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" });

export interface BackDeps {
  /** The token and info dir; default the one `explore` writes. */
  dir?: string;
  ps?: () => string;
  post?: Post;
  /** Waits for a pid to leave, then signals it (`endProcess`). */
  end?: (pid: number, waitMs: number) => Promise<unknown>;
  log?: (line: string) => void;
}

/**
 * Quits that Chrome, reads its tabs, closes the moved server (journal kept). Returns the
 * site and the rerun's command line; the caller starts it (`explore --background`).
 */
export async function bringBack(
  port: number,
  deps: BackDeps = {},
): Promise<{ site: string; argv: string[]; tabs: number }> {
  const dir = deps.dir ?? join(tmpdir(), "autobrowse");
  const log = deps.log ?? (() => undefined);
  const end = deps.end ?? ((pid: number, ms: number) => endProcess(pid, ms));
  let info: ExploreInfo;
  try {
    info = JSON.parse(readFileSync(join(dir, `explore-${port}.json`), "utf8")) as ExploreInfo;
  } catch {
    throw new Error(`no explore session on ${port}`);
  }
  const moved = info.moved;
  if (!moved) throw new Error(`port ${port}: explore ${info.site} is not in a Chrome window`);
  // SIGTERM: Chrome writes its session file on the way out (~200 ms)
  const chrome = chromeOn(moved.profileDir, deps.ps);
  await Promise.all(chrome.map((pid) => end(pid, 0)));
  if (chrome.length) log(`quit Chrome (${chrome.join(", ")})`);
  let saved: { tabs: string[]; active: number } | null = null;
  try {
    const s = readSavedTabs(moved.profileDir);
    if (s) {
      const web = s.tabs.map((t, i) => ({ url: t.url, front: i === s.active }));
      const kept = web.filter((t) => /^https?:/.test(t.url));
      if (kept.length)
        saved = {
          tabs: kept.map((t) => t.url),
          active: Math.max(
            0,
            kept.findIndex((t) => t.front),
          ),
        };
    }
  } catch (err) {
    log(
      `Chrome's tabs unread (${err instanceof Error ? err.message : String(err)}); the tabs at the move`,
    );
  }
  const restore: RestoreFile = saved ?? { tabs: moved.urls, active: 0 };
  const file = join(dir, `explore-${port}.restore.json`);
  writeFileSync(file, JSON.stringify(restore), { mode: 0o600 });
  // the journal stays: the new session resumes it
  await (deps.post ?? post)(port, { cmd: "close", keep: true, why: "brought back from Chrome" });
  await end(info.pid, 30_000);
  return { site: info.site, argv: backArgv(moved.argv, port, file), tabs: restore.tabs.length };
}
