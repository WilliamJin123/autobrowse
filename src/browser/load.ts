/**
 * The machine's browser load for a host scheduler (wren's host agent): every browser on any
 * profile folder, the job that launched it, and OS memory. No footprint read: it runs often.
 * A person's own browser with no `--user-data-dir` is not counted.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type MemoryNow, memoryNow } from "./browsers.js";
import { jobsOf } from "./owner.js";
import { listProcs, type Proc, profileRoots } from "./reap.js";

export interface LoadBrowser {
  pid: number;
  dir: string;
  /** `AUTOBROWSE_JOB` or the launchd label of its launcher; null when none names one. */
  job: string | null;
  /** Seconds since it started. */
  age: number;
  /** Resident KB of the root process only. */
  rssKb: number;
}

export interface Load {
  memory: MemoryNow;
  browsers: LoadBrowser[];
  /** Autobrowse Live (the hub and its WebKit helpers) at its footprint, MB; 0 when it is not up. */
  liveMb: number;
}

/** The hub writes `live-mem.json` beside its socket every 10 s (hub_mac.rs write_live_mem). */
export const LIVE_MEM = join(homedir(), "Library", "Caches", "autobrowse", "live", "live-mem.json");

/** The hub's MB; 0 when the file is missing or older than 60 s (the hub is gone). */
export function liveMbOf(text: string | null, now = Date.now()): number {
  try {
    const v = JSON.parse(text ?? "") as { at?: unknown; mb?: unknown };
    return typeof v.at === "number" && typeof v.mb === "number" && now - v.at <= 60_000 ? v.mb : 0;
  } catch {
    return 0;
  }
}

export function loadOf(
  procs: Proc[],
  jobs: Map<number, string>,
  memory: MemoryNow,
  liveMb = 0,
): Load {
  return {
    memory,
    liveMb,
    browsers: profileRoots(procs).map((p) => ({
      pid: p.pid,
      dir: p.dir,
      job: jobs.get(p.pid) ?? null,
      age: p.age ?? 0,
      rssKb: p.rss ?? 0,
    })),
  };
}

export async function loadNow(): Promise<Load> {
  const procs = await listProcs();
  const roots = profileRoots(procs).map((p) => p.pid);
  const jobs = await jobsOf(roots, procs).catch(() => new Map<number, string>());
  let text: string | null = null;
  try {
    text = readFileSync(LIVE_MEM, "utf8");
  } catch {}
  return loadOf(procs, jobs, memoryNow(), liveMbOf(text));
}

// bin/autobrowse `load --json` fast path
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  console.log(JSON.stringify(await loadNow()));
