/**
 * The machine's browser load for a host scheduler (wren's host agent): every browser on any
 * profile folder, the job that launched it, and OS memory. No footprint read: it runs often.
 * A person's own browser with no `--user-data-dir` is not counted.
 */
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
}

export function loadOf(procs: Proc[], jobs: Map<number, string>, memory: MemoryNow): Load {
  return {
    memory,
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
  return loadOf(procs, jobs, memoryNow());
}

// bin/autobrowse `load --json` fast path
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  console.log(JSON.stringify(await loadNow()));
