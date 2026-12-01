/**
 * The session's link to the live hub (designs/2026-11-25-live-view.md §Hub): one app per Mac
 * user shows every session. JSON lines over a Unix socket; the hub never drives a page.
 *
 * out: add, url, state, attention, calm, clip, pick, front, moved; `autobrowse hub`: open
 * in:  hello {v,pid,build}, watch, visible, picked, opened, later, pause, back, closed
 */
import { execFile, spawn } from "node:child_process";
import { type FSWatcher, mkdirSync, statSync, watch } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  type HostEvent,
  liveApp,
  liveBinary,
  type OverlayHost,
  stampOf,
} from "../explore/overlay-host.js";
import { jobOfEnv } from "./owner.js";

/** The protocol version, in the socket's name: an older hub never serves a newer session. */
export const HUB_VERSION = 1;
/** sockaddr_un's path on macOS, less its NUL. */
const SOCK_MAX = 103;
/** One line past this is not a hub's: the link drops. */
const LINE_MAX = 1_000_000;
/** A hub we started that never answers in this time is dead. */
const START_MS = 15_000;

export type HubKind = "explore" | "flow" | "workflow" | "desk" | "run";

/** A scheduled job's run: the hub row's clock line. */
export interface HubJob {
  name: string;
  /** The schedule in short words ("daily 10:15"); absent on a run by hand. */
  every?: string | undefined;
  /** The next tick, ISO. */
  next?: string | undefined;
}

/** The runner's job (`job:<name>/<run>` in `AUTOBROWSE_JOB`), with its schedule; null for anything else. */
export function hubJobOf(env: NodeJS.ProcessEnv = process.env): HubJob | null {
  const name = /^job:([^/]+)\//.exec(jobOfEnv(env) ?? "")?.[1];
  if (!name) return null;
  // JOB_*: wren's host agent; WREN_JOB_*: command-run.mjs until the swap
  const every = (env.JOB_EVERY ?? env.WREN_JOB_EVERY)?.trim();
  const next = (env.JOB_NEXT ?? env.WREN_JOB_NEXT)?.trim();
  return {
    name,
    ...(every ? { every } : {}),
    ...(next && !Number.isNaN(Date.parse(next)) ? { next } : {}),
  };
}

export interface HubAdd {
  /** One per session, stable across hub restarts. */
  id: string;
  site: string;
  kind: HubKind;
  profile?: string | undefined;
  /** A headless run: no live view until a person opens its row (`watch`). */
  lazy: boolean;
  /** The row has a Pause: an agent loop reads the tray. */
  pausable: boolean;
  /** The row offers Bring back (an explore session moved to Chrome). */
  back?: boolean | undefined;
  /** A scheduled job runs it (`hubJobOf`). */
  job?: HubJob | undefined;
}

export interface HubOptions {
  /** The socket; default `hubSocket()`. Tests pass a short temp path. */
  sock?: string | undefined;
  /** Start a hub on `sock`; default the app bundle's `overlay-host hub`. */
  start?: ((sock: string) => Promise<void>) | undefined;
  log?: ((line: string) => void) | undefined;
}

export interface HubLink {
  /** Connect, starting a hub when `start`; false when none answers. */
  ready(start: boolean): Promise<boolean>;
  /** This connection as the live view's host: `exit` when it drops, then a new one. */
  host(): OverlayHost;
  send(m: HostEvent): void;
  /** Every event, across reconnects; a drop is `{t:"exit"}`. */
  on(fn: (e: HostEvent) => void): void;
  readonly connected: boolean;
  close(): void;
}

/** `~/Library/Caches/autobrowse/live/hub-1.sock` (macOS). */
export function hubSocket(): string {
  return join(homedir(), "Library", "Caches", "autobrowse", "live", `hub-${HUB_VERSION}.sock`);
}

/** The socket's folder: ours alone (0700), else null and why. */
function ownFolder(sock: string): string | null {
  const dir = dirname(sock);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = statSync(dir);
    if (typeof process.getuid === "function" && st.uid !== process.getuid())
      return `the hub folder ${dir} is not this user's`;
    if ((st.mode & 0o077) !== 0) return `the hub folder ${dir} is open to other users`;
    return null;
  } catch (e) {
    return `the hub folder: ${(e as Error).message}`;
  }
}

async function startApp(sock: string): Promise<void> {
  const exe = await liveBinary();
  // <app>/Contents/MacOS/overlay-host → the bundle's own pages
  const page = join(dirname(dirname(exe)), "Resources", "hub.html");
  // detached: the hub outlives the session that started it
  // cwd too: nothing of the hub's sits under ~/Documents
  spawn(exe, ["hub", sock, page], {
    cwd: dirname(sock),
    detached: true,
    stdio: "ignore",
  }).unref();
}

/** Lines in, one JSON event each; a line too long drops the link. */
function lines(sock: Socket, fn: (e: HostEvent) => void): void {
  let rest = "";
  sock.setEncoding("utf8");
  sock.on("data", (d: string) => {
    rest += d;
    for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
      const line = rest.slice(0, i);
      rest = rest.slice(i + 1);
      try {
        const e = JSON.parse(line) as HostEvent;
        if (e && typeof e.t === "string") fn(e);
      } catch {
        // not a line of ours
      }
    }
    if (rest.length > LINE_MAX) sock.destroy();
  });
}

/** One connection: resolves after the hub's `hello` (its pid), null when nobody answers. */
function dial(
  path: string,
  onEvent: (e: HostEvent) => void,
): Promise<{ s: Socket; pid: number; build: string } | null> {
  return new Promise((resolve) => {
    const s = createConnection(path);
    let done = false;
    let pid = 0;
    let build = "";
    const end = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!ok) s.destroy();
      resolve(ok ? { s, pid, build } : null);
    };
    const timer = setTimeout(() => end(false), 2_000);
    timer.unref();
    s.once("error", () => end(false));
    s.once("close", () => end(false));
    lines(s, (e) => {
      if (!done) {
        if (e.t === "hello" && e.v === HUB_VERSION) {
          pid = typeof e.pid === "number" ? e.pid : 0;
          build = typeof e.build === "string" ? e.build : "";
          end(true);
        } else end(false);
        return;
      }
      onEvent(e);
    });
    s.unref();
  });
}

/** The session's hub link; null when the hub is off here (not macOS, tests with no socket). */
export function joinHub(add: HubAdd, opts: HubOptions = {}): HubLink | null {
  if (process.platform !== "darwin" && !opts.sock) return null;
  // tests never start the person's hub
  if (process.env.VITEST && !opts.sock) return null;
  const path = opts.sock ?? hubSocket();
  const log = opts.log ?? (() => undefined);
  if (Buffer.byteLength(path) > SOCK_MAX) {
    log(`live hub: the socket path is longer than ${SOCK_MAX} bytes`);
    return null;
  }
  const no = ownFolder(path);
  if (no) {
    log(`live hub: ${no}`);
    return null;
  }
  const start = opts.start ?? startApp;

  let sock: Socket | null = null;
  let pid = 0;
  let closed = false;
  let dialing: Promise<boolean> | null = null;
  let watcher: FSWatcher | null = null;
  const always: Array<(e: HostEvent) => void> = [];
  /** This connection's listeners: the live view's, dropped with it. */
  let epoch: Array<(e: HostEvent) => void> = [];
  // what a new hub needs to show this session as it was
  const last = new Map<string, HostEvent>();
  const KEEP = new Set(["url", "state", "attention", "moved"]);
  // the hub says `visible` on change only: a live view that joins late (a watched run) needs the last one
  let shown: HostEvent | null = null;

  const write = (m: HostEvent) => {
    if (sock?.writable) sock.write(`${JSON.stringify(m)}\n`);
  };
  const emit = (e: HostEvent) => {
    if (e.t === "visible") shown = e;
    for (const fn of [...always, ...epoch]) fn(e);
  };
  const onEvent = (e: HostEvent) => emit(e);

  const attach = (s: Socket) => {
    sock = s;
    stopWatch();
    s.on("close", () => {
      if (sock !== s) return;
      sock = null;
      shown = null;
      const gone = epoch;
      epoch = [];
      for (const fn of [...always, ...gone]) fn({ t: "exit", code: null });
      if (!closed && add.lazy) watchFor();
    });
    s.on("error", () => undefined);
    write({ t: "add", ...add });
    for (const m of last.values()) write(m);
  };

  /** Connect once; with `boot`, start a hub first and wait for it. */
  const connect = async (boot: boolean): Promise<boolean> => {
    const tryOnce = async () => {
      const got = await dial(path, onEvent);
      if (!got) return false;
      if (closed) {
        got.s.destroy();
        return false;
      }
      pid = got.pid;
      attach(got.s);
      return true;
    };
    if (await tryOnce()) return true;
    if (!boot || closed) return false;
    try {
      await start(path);
    } catch (e) {
      log(`live hub: ${(e as Error).message}`);
      return false;
    }
    const end = Date.now() + START_MS;
    while (!closed && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 100).unref());
      if (await tryOnce()) return true;
    }
    if (!closed) log("live hub: the hub never answered");
    return false;
  };

  const ready = (boot: boolean): Promise<boolean> => {
    if (sock) return Promise.resolve(true);
    if (closed) return Promise.resolve(false);
    dialing ??= connect(boot).finally(() => {
      dialing = null;
    });
    // a lazy dial in flight, then a person asks: start one after it
    return dialing.then((ok) => (ok || !boot || closed ? ok : ready(true)));
  };

  /** A lazy run: join when a hub's socket shows up. */
  const watchFor = () => {
    if (watcher || closed) return;
    try {
      watcher = watch(dirname(path), (_ev, name) => {
        if (name === basename(path)) void ready(false);
      });
      watcher.unref();
    } catch (e) {
      log(`live hub: ${(e as Error).message}`);
    }
  };
  const stopWatch = () => {
    watcher?.close();
    watcher = null;
  };

  if (add.lazy)
    void ready(false).then((ok) => {
      if (!ok) watchFor();
    });

  const link: HubLink = {
    ready,
    host() {
      const mine: Array<(e: HostEvent) => void> = [];
      return {
        ...(pid ? { pid } : {}),
        send: (o) => link.send(o),
        on(fn) {
          mine.push(fn);
          epoch.push(fn);
          const was = shown;
          if (was) queueMicrotask(() => epoch.includes(fn) && fn(was));
        },
        // the live view's close ends its pane, never the session's row
        close: () => {
          epoch = epoch.filter((f) => !mine.includes(f));
          link.send({ t: "url", url: null });
        },
      };
    },
    send(m) {
      if (closed) return;
      // the live view's first word: the viewer's address
      const out = m.t === "open" ? { t: "url", url: m.url } : stripHtml(m);
      if (KEEP.has(out.t)) last.set(out.t, out);
      if (out.t === "calm") last.delete("attention");
      if (sock) write(out);
      // a person is asked for: a dead or missing hub starts
      else if (out.t === "attention") void ready(true);
    },
    on(fn) {
      always.push(fn);
    },
    get connected() {
      return !!sock;
    },
    close() {
      if (closed) return;
      closed = true;
      stopWatch();
      sock?.end();
      sock = null;
    },
  };
  return link;
}

/** The hub draws its own text: never page-made html. */
function stripHtml(m: HostEvent): HostEvent {
  if (!("html" in m)) return m;
  const { html: _, ...rest } = m;
  return rest as HostEvent;
}

export interface HubOpened {
  /** front: a hub was up and came front; started: none was up; restarted: an older build was replaced */
  how: "front" | "started" | "restarted";
  /** the hub up is from an older build (left up: no `restart`) */
  stale: boolean;
}

/**
 * A person's ask (`autobrowse hub`, designs/2026-11-25-live-view.md §Open by hand): the app comes
 * front and stays while its window does. A hub up already is asked over its socket; with `restart`,
 * one from an older build quits first (its lazy runs rejoin the new one; explore rows come back at
 * their next ask).
 */
export async function openHub(
  opts: {
    restart?: boolean;
    sock?: string;
    /** puts the app in place, gives its stamp (tests: no bundle) */
    install?: () => Promise<string>;
    /** the app's own launch (tests: a fake hub) */
    launch?: () => Promise<void>;
  } = {},
): Promise<HubOpened> {
  if (process.platform !== "darwin" && !opts.sock)
    throw new Error("the live hub runs on macOS only");
  const install =
    opts.install ??
    (async () => {
      await liveBinary();
      return stampOf(liveApp());
    });
  const want = await install();
  // LaunchServices: the app's own launch, as from Spotlight or the Dock. A hub up from this bundle
  // gets a reopen; macOS grants the activation, which an app's own activate call may not get
  const launch = opts.launch ?? (async () => void (await promisify(execFile)("open", [liveApp()])));
  const path = opts.sock ?? hubSocket();
  const no = ownFolder(path);
  if (no) throw new Error(no);
  const up = await dial(path, () => undefined);
  const stale = !!up && up.build !== want;
  if (up && !stale) {
    up.s.destroy();
    await launch();
    return { how: "front", stale };
  }
  if (up && !opts.restart) {
    // an older bundle: `open` would start a second app; the hub up is asked instead
    up.s.end(`${JSON.stringify({ t: "open" })}\n`);
    return { how: "front", stale };
  }
  if (up) {
    up.s.destroy();
    if (up.pid) {
      process.kill(up.pid, "SIGTERM");
      const end = Date.now() + 5_000;
      while (Date.now() < end && alive(up.pid)) await new Promise((r) => setTimeout(r, 100));
      if (alive(up.pid)) throw new Error(`the old hub (pid ${up.pid}) did not quit`);
    }
  }
  await launch();
  return { how: up ? "restarted" : "started", stale: false };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
