/**
 * The overlay's native window (designs/2026-11-04-overlay-out-of-page.md): `native/overlay` (Rust,
 * wry), one process per session, JSON lines both ways. The package carries a prebuilt binary
 * per platform in `assets/overlay/bin/<platform>-<arch>/`; a checkout without one builds it with cargo.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { livePage } from "../browser/live-pages.js";

const run = promisify(execFile);

/** Lines from the host: `ready`, `found`/`lost` (the Chrome window), `moved` (its size), `js` (the panel's posts). */
export type HostEvent = { t: string; [k: string]: unknown };

export interface OverlayHost {
  /** The host's process: a session over windows leaves its window out of `windows` answers. */
  pid?: number;
  send(o: { t: string; [k: string]: unknown }): void;
  on(fn: (e: HostEvent) => void): void;
  close(): void;
}

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const EXE = process.platform === "win32" ? "overlay-host.exe" : "overlay-host";
const CRATE = join(ROOT, "native", "overlay");
const LIVE_DIR = join(ROOT, "assets", "live-view");
/** the Dock icon: the autobrowse mark (assets/brand) on a macOS tile */
const LIVE_ICON = join(LIVE_DIR, "AppIcon.icns");

function cacheDir(): string {
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches", "autobrowse");
  if (process.platform === "win32")
    return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "autobrowse");
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "autobrowse");
}

/** Every file cargo reads for the binary, in a fixed order. */
function crateFiles(): string[] {
  const out = ["Cargo.toml", "Cargo.lock"].map((f) => join(CRATE, f));
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(join(CRATE, "src"));
  return out;
}

/** an edit is a new hash, so a new build */
function crateHash(): string {
  const h = createHash("sha256");
  for (const p of crateFiles()) h.update(basename(p)).update(readFileSync(p));
  return h.digest("hex").slice(0, 12);
}

/** Why this machine cannot draw one, before any binary is looked for; null when it can. */
function unsupported(): string | null {
  if (!["darwin", "win32", "linux"].includes(process.platform))
    return `the overlay has no window host for ${process.platform}`;
  if (process.platform === "linux" && !process.env.DISPLAY)
    return "the overlay needs X11 (DISPLAY is unset; Wayland cannot place a window over Chrome's)";
  return null;
}

let built: Promise<string> | null = null;
/** The binary: the package's prebuilt one, else (a checkout) a cargo build cached per source hash. */
export function hostBinary(): Promise<string> {
  built ??= (async () => {
    const no = unsupported();
    if (no) throw new Error(no);
    const key = `${process.platform}-${process.arch}`;
    const shipped = join(ROOT, "assets", "overlay", "bin", key, EXE);
    if (existsSync(shipped)) return shipped;
    if (!existsSync(join(CRATE, "Cargo.toml")))
      throw new Error(`the overlay has no prebuilt host for ${key}`);
    const dir = cacheDir();
    const bin = join(
      dir,
      `overlay-host-${crateHash()}${process.platform === "win32" ? ".exe" : ""}`,
    );
    if (existsSync(bin)) return bin;
    mkdirSync(dir, { recursive: true });
    const target = join(dir, "overlay-target");
    // cold wry builds take minutes
    await run(
      "cargo",
      ["build", "--release", "--manifest-path", join(CRATE, "Cargo.toml"), "--target-dir", target],
      { timeout: 900_000 },
    ).catch((e: Error) => {
      throw new Error(`the overlay host needs cargo to build here: ${e.message.split("\n")[0]}`);
    });
    // per-pid temp, then rename: two sessions building at once never see half a binary
    const tmp = `${bin}.${process.pid}`;
    copyFileSync(join(target, "release", EXE), tmp);
    renameSync(tmp, bin);
    return bin;
  })();
  built.catch(() => {
    built = null;
  });
  return built;
}

/** The live view's Info.plist: the Dock and menu say "Autobrowse Live"; http to 127.0.0.1 loads. */
const LIVE_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Autobrowse Live</string>
<key>CFBundleDisplayName</key><string>Autobrowse Live</string>
<key>CFBundleIdentifier</key><string>com.wrenautomation.autobrowse.live</string>
<key>CFBundleExecutable</key><string>${EXE}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
`;

/** The hub's pages, in the bundle: the app never reads the repo, so macOS never asks it for ~/Documents. */
const LIVE_PAGES = ["hub.html", "toast.html"];

/** The app a person opens (Spotlight, the Dock, `autobrowse hub`): one fixed path and name, no hash. */
export function liveApp(): string {
  return join(homedir(), "Applications", "Autobrowse Live.app");
}

/**
 * The build in the bundle: binary, plist, icon and pages. A change to any one is a new bundle.
 * `<hash> <tag>`: the tag ranks builds (`buildAbove`): `v<version>` from npm, `dev.<ms>` from a checkout.
 */
function liveStamp(bin: string): string {
  const h = createHash("sha256")
    .update(readFileSync(bin))
    .update(LIVE_PLIST)
    .update(readFileSync(LIVE_ICON));
  for (const p of LIVE_PAGES) h.update(p).update(livePage(p));
  return `${h.digest("hex").slice(0, 12)} ${buildTag(bin)}`;
}

/**
 * npm: the package's version; a checkout (no prebuilt binary): its newest source's mtime.
 * Sources only, never the built binary: a fresh cargo build of an old snapshot (git archive keeps
 * commit times) must not outrank main (12-02: a bisect at 9adbe5d swapped the hub page back).
 */
function buildTag(bin: string): string {
  const shipped = join(
    ROOT,
    "assets",
    "overlay",
    "bin",
    `${process.platform}-${process.arch}`,
    EXE,
  );
  if (bin === shipped) {
    const v = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version?: string })
      .version;
    return `v${v ?? "0.0.0"}`;
  }
  const files = [
    ...crateFiles(),
    LIVE_ICON,
    join(LIVE_DIR, "machines.js"),
    ...LIVE_PAGES.map((p) => join(LIVE_DIR, p)),
  ];
  return `dev.${Math.max(...files.map((f) => Math.floor(statSync(f).mtimeMs)))}`;
}

/** A tag's rank: none (before 12-01) < any npm version < a checkout's; then version, then mtime. */
function rankOf(build: string): number[] {
  const tag = build.trim().split(/\s+/)[1] ?? "";
  const v = /^v(\d+)\.(\d+)\.(\d+)/.exec(tag);
  if (v) return [1, Number(v[1]), Number(v[2]), Number(v[3])];
  const d = /^dev\.(\d+)$/.exec(tag);
  if (d) return [2, Number(d[1])];
  return [0];
}

/** `mine` is a later build than `theirs`: strict, so two builds never replace each other in turn. */
export function buildAbove(mine: string, theirs: string): boolean {
  const a = rankOf(mine);
  const b = rankOf(theirs);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

/** This package's hub build, with nothing installed: a run compares it with the hub's. */
export async function liveBuild(): Promise<string> {
  return liveStamp(await hostBinary());
}

/** The stamp of the bundle at `app`; "" when there is none. */
export function stampOf(app: string): string {
  try {
    return readFileSync(join(app, "Contents", "Resources", "stamp"), "utf8").trim();
  } catch {
    return "";
  }
}

const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

/**
 * macOS: the host binary inside `~/Applications/Autobrowse Live.app` (designs/2026-11-25-live-view.md
 * §Open by hand). A new build (binary, pages, icon) replaces the bundle in place; a hub running from
 * the old one keeps its binary until it quits.
 */
export async function liveBinary(): Promise<string> {
  const bin = await hostBinary();
  const stamp = liveStamp(bin);
  const app = liveApp();
  const exe = join(app, "Contents", "MacOS", EXE);
  if (stampOf(app) === stamp && existsSync(exe)) return exe;
  // per-pid temp, then rename: two sessions never see half a bundle
  const tmp = `${app}.${process.pid}`;
  const res = join(tmp, "Contents", "Resources");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(join(tmp, "Contents", "MacOS"), { recursive: true });
  mkdirSync(res, { recursive: true });
  writeFileSync(join(tmp, "Contents", "Info.plist"), LIVE_PLIST);
  copyFileSync(LIVE_ICON, join(res, "AppIcon.icns"));
  for (const p of LIVE_PAGES) writeFileSync(join(res, p), livePage(p));
  copyFileSync(bin, join(tmp, "Contents", "MacOS", EXE));
  // last: a bundle with a stamp is whole
  writeFileSync(join(res, "stamp"), `${stamp}\n`);
  // the old bundle aside, then the new one in: rename never replaces a folder that has files
  const old = `${app}.old-${process.pid}`;
  try {
    renameSync(app, old);
  } catch {
    // none yet, or another session moved it
  }
  try {
    renameSync(tmp, app);
  } catch {
    // another session won the rename
    rmSync(tmp, { recursive: true, force: true });
  }
  rmSync(old, { recursive: true, force: true });
  // Spotlight and the Dock: the new bundle's name and icon now, not at the next index
  execFile(LSREGISTER, ["-f", app], () => undefined).unref();
  dropHashedBundles();
  return exe;
}

/** The bundles before 12-01 (`Autobrowse Live-<hash>.app` in the cache): the Dock showed the hash. */
function dropHashedBundles(): void {
  try {
    for (const n of readdirSync(cacheDir()))
      if (/^Autobrowse Live-[0-9a-f]{12}\.app$/.test(n))
        rmSync(join(cacheDir(), n), { recursive: true, force: true });
  } catch {
    // no cache folder
  }
}

/** A host that never says `ready` in this time is dead (a missing system library, no display). */
const READY_MS = 15_000;

/** A host process; null when this machine cannot draw one (the reason in `why`). */
export async function nativeHost(why: (reason: string) => void): Promise<OverlayHost | null> {
  let bin: string;
  try {
    bin = await hostBinary();
  } catch (e) {
    why((e as Error).message);
    return null;
  }
  // X11 only on Linux: under Wayland the window cannot be placed or stacked
  const env = process.platform === "linux" ? { ...process.env, GDK_BACKEND: "x11" } : process.env;
  const child: ChildProcess = spawn(bin, [], {
    stdio: ["pipe", "pipe", "pipe"],
    env,
  });
  child.unref();
  const fns: Array<(e: HostEvent) => void> = [];
  let open = true;
  let err = "";
  const ready = new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => resolve("the overlay host never started"), READY_MS);
    timer.unref();
    const done = (r: string | null) => {
      clearTimeout(timer);
      resolve(r);
    };
    fns.push((e) => {
      if (e.t === "ready") done(null);
    });
    child.on("error", (e) => done(`the overlay host failed: ${e.message}`));
    child.on("exit", (code) => {
      open = false;
      done(`the overlay host exited (${code}): ${err.split("\n")[0] || "no message"}`);
      // after ready: the person quit it, or it died
      for (const fn of fns) fn({ t: "exit", code });
    });
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (d: string) => {
    // the first lines say why it died; keep no more
    if (err.length < 2_000) err += d;
  });
  let rest = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (d: string) => {
    rest += d;
    for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
      const line = rest.slice(0, i);
      rest = rest.slice(i + 1);
      try {
        const e = JSON.parse(line) as HostEvent;
        for (const fn of fns) fn(e);
      } catch {
        // not a line of ours
      }
    }
  });
  // the session's event loop never waits on the host
  for (const s of [child.stdout, child.stdin, child.stderr])
    (s as unknown as { unref?: () => void })?.unref?.();
  child.stdin?.on("error", () => undefined);
  const close = () => {
    if (!open) return;
    open = false;
    child.stdin?.end();
    // stdin's end is the host's exit; a hung one goes anyway
    setTimeout(() => child.kill(), 1_000).unref();
  };
  const failed = await ready;
  if (failed) {
    close();
    why(failed);
    return null;
  }
  return {
    ...(child.pid ? { pid: child.pid } : {}),
    send(o) {
      if (open && child.stdin?.writable) child.stdin.write(`${JSON.stringify(o)}\n`);
    },
    on(fn) {
      fns.push(fn);
    },
    close,
  };
}
