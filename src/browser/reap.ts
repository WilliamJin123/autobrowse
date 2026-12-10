/**
 * A browser whose owner died keeps running: a crashed CLI, a killed worker.
 * It holds its profile (the next launch into it fails) and memory. Such a
 * browser is an orphan: its root process was handed to init (ppid 1). This
 * finds the orphans on our own profiles and stops them. A browser whose
 * owner is alive is never touched, however old: the owner closes it (an
 * explore session closes itself when idle). A background-launched browser
 * (`browser/background-launch`) is init's child from birth: its owner is the
 * pid in its `--autobrowse-owner` flag.
 */
import { execFile } from "node:child_process";
import { basename } from "node:path";
import { promisify } from "node:util";
import { OWNER_FLAG } from "./background-launch.js";

export interface Proc {
  pid: number;
  ppid: number;
  command: string;
  /** Memory, KB: resident, or the footprint where `withFootprint` read it. */
  rss?: number;
  /** Seconds since it started. */
  age?: number;
}

export interface Orphan {
  pid: number;
  profile: string;
}

/**
 * The profile folder a browser process runs on: Chromium and WebKit `--user-data-dir=<dir>`,
 * Firefox `-profile <dir>`. null for a helper (`--type=`) or any other process.
 */
export function profileFolderOf(command: string): string | null {
  if (command.includes("--type=")) return null;
  // the folder ends at the next flag or a trailing URL (`plainLaunch` puts URLs after it)
  const end = String.raw`(?=\s+(?:-|[a-z][a-z0-9+.-]*:)|\s*$)`;
  const m =
    new RegExp(String.raw`(?:^|\s)--user-data-dir=(.+?)${end}`).exec(command) ??
    new RegExp(String.raw`(?:^|\s)-profile\s+(.+?)${end}`).exec(command);
  return m?.[1] ? m[1].replace(/\/$/, "") : null;
}

/**
 * Each browser process with its profile folder. Of a chain on one folder only the innermost
 * counts: WebKit's `pw_run.sh` waits on Playwright.app without `exec`, so a signal to the
 * wrapper leaves the browser on the profile.
 */
export function profileRoots(procs: Proc[]): Array<Proc & { dir: string; outerPpid: number }> {
  const on = new Map<number, string>();
  for (const p of procs) {
    const dir = profileFolderOf(p.command);
    if (dir) on.set(p.pid, dir);
  }
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const wrappers = new Set(
    procs.filter((p) => on.has(p.pid) && on.get(p.ppid) === on.get(p.pid)).map((p) => p.ppid),
  );
  return procs.flatMap((p) => {
    const dir = on.get(p.pid);
    if (!dir || wrappers.has(p.pid)) return [];
    // the chain's top decides orphanhood: the wrapper, not the app, goes to init
    let top = p;
    for (let up = byPid.get(top.ppid); up && on.get(up.pid) === dir; up = byPid.get(up.ppid))
      top = up;
    return [{ ...p, dir, outerPpid: top.ppid }];
  });
}

/** Root browser processes (not helpers) on a profile under `profilesDir`, whoever owns them. */
export function browserRoots(
  procs: Proc[],
  profilesDir: string,
): Array<Proc & Orphan & { outerPpid: number }> {
  const base = `${profilesDir.replace(/\/$/, "")}/`;
  return profileRoots(procs)
    .filter((p) => p.dir.startsWith(base))
    .map(({ dir, outerPpid, ...p }) => ({ ...p, outerPpid, profile: basename(dir) }));
}

const OWNER_RE = new RegExp(`${OWNER_FLAG}=(\\d+)`);

/** The owner a background-launched browser names on its command line; null for any other. */
export function ownerPid(command: string): number | null {
  const m = OWNER_RE.exec(command);
  return m ? Number(m[1]) : null;
}

/** Root browser processes (not helpers) on a profile under `profilesDir`, with no live owner. */
export function orphanBrowsers(procs: Proc[], profilesDir: string, self = process.pid): Orphan[] {
  // In a container the worker can be init itself: ppid 1 is then our own live browser.
  if (self === 1) return [];
  const live = new Set(procs.map((p) => p.pid));
  return browserRoots(procs, profilesDir)
    .filter((p) => {
      if (p.outerPpid !== 1) return false;
      const owner = ownerPid(p.command);
      return owner === null || !live.has(owner);
    })
    .map((p) => ({ pid: p.pid, profile: p.profile }));
}

/** `ps` etime, `[[dd-]hh:]mm:ss`, in seconds. */
export function etimeSeconds(etime: string): number {
  const [days, clock = ""] = etime.includes("-") ? etime.split("-") : ["0", etime];
  return clock.split(":").reduce((s, n) => s * 60 + Number(n), 0) + Number(days) * 86_400;
}

export async function listProcs(): Promise<Proc[]> {
  const { stdout } = await promisify(execFile)("ps", ["-axo", "pid=,ppid=,rss=,etime=,command="], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const procs: Proc[] = [];
  for (const line of stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (m)
      procs.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        rss: Number(m[3]),
        age: etimeSeconds(m[4] ?? "0"),
        command: m[5] ?? "",
      });
  }
  return procs;
}

/**
 * macOS: each pid's footprint in KB, compressed and swapped pages too. Under swap `ps` shows a
 * tenth of it (measured 11-05: a browser at 100 MB resident held 1.5 GB). Empty off macOS or on failure.
 */
export async function footprintKb(pids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (process.platform !== "darwin" || pids.length === 0) return out;
  const { stdout } = await promisify(execFile)("footprint", pids.map(String), {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 10_000,
  }).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? "" })); // a pid gone mid-read: the rest still print
  const unit: Record<string, number> = { B: 1 / 1024, KB: 1, MB: 1024, GB: 1024 * 1024 };
  for (const m of stdout.matchAll(/\[(\d+)\]: \S+\s+Footprint: ([\d.]+) (B|KB|MB|GB)\b/g))
    out.set(Number(m[1]), Math.round(Number(m[2]) * (unit[m[3] as string] ?? 1)));
  return out;
}

/** Stop every orphan on our profiles; `dry` only names them. Never throws: a sweep is best effort. */
export async function reapOrphans(
  profilesDir: string,
  o: { dry?: boolean; procs?: () => Promise<Proc[]>; kill?: (pid: number) => void } = {},
): Promise<Orphan[]> {
  const procs = await (o.procs ?? listProcs)().catch(() => []);
  const orphans = orphanBrowsers(procs, profilesDir);
  if (o.dry) return orphans;
  const kill = o.kill ?? ((pid: number) => process.kill(pid, "SIGTERM"));
  return orphans.filter((x) => {
    try {
      kill(x.pid);
      return true;
    } catch {
      return false; // gone already
    }
  });
}

/** Temp dirs a file-handling step makes and removes; one a crash left behind is only ever seconds old when in use. */
export const TEMP_PREFIXES = ["run-files-", "upload-", "passwords-"] as const;

/**
 * Remove our temp dirs older than `olderThanMs` (a crash mid-upload leaves a
 * copy of the file; a crashed Passwords import leaves logins on disk).
 * Returns how many went. Never throws.
 */
export async function reapTempDirs(
  o: { dir?: string; olderThanMs?: number; now?: number } = {},
): Promise<number> {
  const { readdir, rm, stat } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = o.dir ?? tmpdir();
  const cutoff = (o.now ?? Date.now()) - (o.olderThanMs ?? 60 * 60_000);
  let gone = 0;
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (!TEMP_PREFIXES.some((p) => name.startsWith(p))) continue;
    const path = join(dir, name);
    const st = await stat(path).catch(() => null);
    if (!st?.isDirectory() || st.mtimeMs > cutoff) continue;
    await rm(path, { recursive: true, force: true }).then(
      () => gone++,
      () => {},
    );
  }
  return gone;
}

/** A Chrome main process (any build); helpers carry `--type=`. */
const CHROME_ROOT = /(Google Chrome|Chromium|Google Chrome for Testing)(?: |$)/;

/**
 * macOS Chrome runs from a copy of its app made at launch (`$TMPDIR/../X/<bundle>.code_sign_clone/
 * code_sign_clone.*`, about 2 GB) and removes it on a clean quit. A killed Chrome leaves it (12-10:
 * 12 left, 26 GB). Remove each copy no running Chrome maps, older than `olderThanMs` (a launch in
 * flight). lsof fails: nothing goes. Returns the copies removed. Never throws.
 */
export async function reapCodeSignClones(
  o: {
    root?: string;
    procs?: () => Promise<Proc[]>;
    /** `lsof -Fn` text for these pids. */
    openFiles?: (pids: number[]) => Promise<string>;
    olderThanMs?: number;
    now?: number;
  } = {},
): Promise<string[]> {
  if (process.platform !== "darwin" && !o.root) return [];
  const { readdir, rm, stat } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = o.root ?? join(tmpdir(), "..", "X");
  const cutoff = (o.now ?? Date.now()) - (o.olderThanMs ?? 10 * 60_000);
  const clones: string[] = [];
  for (const bundle of await readdir(root).catch(() => [] as string[])) {
    if (!bundle.endsWith(".code_sign_clone")) continue;
    for (const c of await readdir(join(root, bundle)).catch(() => [] as string[]))
      if (c.startsWith("code_sign_clone.")) clones.push(join(root, bundle, c));
  }
  if (!clones.length) return [];
  let held: string;
  try {
    const procs = await (o.procs ?? listProcs)();
    const roots = procs
      .filter((p) => !p.command.includes("--type=") && CHROME_ROOT.test(p.command))
      .map((p) => p.pid);
    held = roots.length
      ? await (
          o.openFiles ??
          (async (pids) =>
            (
              await promisify(execFile)("lsof", ["-Fn", "-p", pids.join(",")], {
                maxBuffer: 64 * 1024 * 1024,
              }).catch((err: { stdout?: string }) => {
                // lsof exits 1 when one pid is gone: its output still holds the rest
                if (typeof err.stdout === "string" && err.stdout) return { stdout: err.stdout };
                throw err;
              })
            ).stdout)
        )(roots)
      : "";
  } catch {
    return [];
  }
  const gone: string[] = [];
  for (const c of clones) {
    // a file inside it, or the folder itself (a directory handle: no trailing slash, 12-10)
    if (held.includes(basename(c))) continue;
    const st = await stat(c).catch(() => null);
    if (!st || st.mtimeMs > cutoff) continue;
    await rm(c, { recursive: true, force: true }).then(
      () => gone.push(c),
      () => {},
    );
  }
  return gone;
}
