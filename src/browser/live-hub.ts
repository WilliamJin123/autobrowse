/**
 * The session's link to the live hub (designs/2026-11-25-live-view.md §Hub): one app per Mac
 * user shows every session. JSON lines over a Unix socket; the hub never drives a page.
 *
 * out: add, url, state, attention, calm, clip, pick, front, moved; `autobrowse hub`: open
 * in:  hello {v,pid,build,on,attended}, watch, visible, picked, opened, later, pause, back, closed
 */
import { execFile, spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  type FSWatcher,
  mkdirSync,
  openSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { createConnection, type Socket } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { notifyOn } from "../app/notify.js";
import {
  buildAbove,
  type HostEvent,
  liveApp,
  liveBinary,
  liveBuild,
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
/** A hub we started that never answers in this time is dead; a lazy run seeks a new one this long. */
const START_MS = 15_000;
/** A lazy run's dials while a hub launches (its socket is there before it answers). */
const SEEK_EVERY_MS = 200;
/** fs.watch can miss an event: a lazy run also tries a socket that is there this often. */
const BACKSTOP_MS = 30_000;
/** A run renews a stale hub at most this often (`renewStale`). */
const RENEW_EVERY_MS = 10 * 60_000;

export type HubKind = "explore" | "flow" | "workflow" | "desk" | "run";

/** A scheduled job's run: the hub row's clock line. */
export interface HubJob {
  name: string;
  /** The schedule in short words ("daily 10:15"); absent on a run by hand. */
  every?: string | undefined;
  /** The next tick, ISO. */
  next?: string | undefined;
  /** The caller's item key (`JOB_REF`): the hub moves the queue item with this id into the run's row. */
  ref?: string | undefined;
}

/** The runner's job (`job:<name>/<run>` in `AUTOBROWSE_JOB`), with its schedule; null for anything else. */
export function hubJobOf(env: NodeJS.ProcessEnv = process.env): HubJob | null {
  const name = /^job:([^/]+)\//.exec(jobOfEnv(env) ?? "")?.[1];
  if (!name) return null;
  // JOB_*: wren's host agent; WREN_JOB_*: command-run.mjs until the swap
  const every = (env.JOB_EVERY ?? env.WREN_JOB_EVERY)?.trim();
  const next = (env.JOB_NEXT ?? env.WREN_JOB_NEXT)?.trim();
  const ref = env.JOB_REF?.trim();
  return {
    name,
    ...(every ? { every } : {}),
    ...(next && !Number.isNaN(Date.parse(next)) ? { next } : {}),
    ...(ref ? { ref } : {}),
  };
}

/** The run's broad topic (`AUTOBROWSE_TOPIC`; wren's host agent sets the pool's repo): the hub's topic filter. */
export function hubTopicOf(env: NodeJS.ProcessEnv = process.env): string | null {
  const t = env.AUTOBROWSE_TOPIC?.trim().toLowerCase().slice(0, 40);
  return t || null;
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
  /** Its broad topic (`hubTopicOf`); absent: the hub takes its queue item's feed topic, else "Other". */
  topic?: string | undefined;
}

/**
 * What a run does with the hub (`BrowserOptions.hub`). `join` (default): a lazy row in a hub that
 * runs, and none is started. `start`: no hub answers, so one starts behind the front app, the
 * same as `autobrowse hub`; it never takes focus.
 */
export type HubMode = "join" | "start";

/** The hub's first line. `on` and `attended` are absent from hubs before 12-01. */
export interface HubHello {
  pid: number;
  build: string;
  /** its window is on screen */
  on?: boolean | undefined;
  /** sessions a person may work in: own windows, interactive sessions (an auto-opened run: none) */
  attended?: number | undefined;
}

export interface HubOptions {
  /** The socket; default `hubSocket()`. Tests pass a short temp path. */
  sock?: string | undefined;
  /** Start a hub on `sock`; default the app bundle's `overlay-host hub`. */
  start?: ((sock: string) => Promise<void>) | undefined;
  /** A lazy run starts a hub when none answers (`HubMode` `start`). */
  boot?: boolean | undefined;
  /**
   * A lazy run that joins a hub of an older build replaces it (`renewStale`). Default on for the
   * person's hub; off with `sock` (tests pass their own).
   */
  renew?: ((hello: HubHello) => Promise<unknown>) | null | undefined;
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

/**
 * A person quit the hub (⌘Q removes its socket; a crash leaves it): runs leave the app closed
 * until a person opens it again (William 12-18, WA-1825).
 */
const quitMark = (sock: string) => `${sock}.quit`;
function markQuit(sock: string): void {
  try {
    writeFileSync(quitMark(sock), `${new Date().toISOString()}\n`, { mode: 0o600 });
  } catch {
    // the folder is gone: nothing to keep closed
  }
}
function clearQuit(sock: string): void {
  try {
    unlinkSync(quitMark(sock));
  } catch {
    // none
  }
}

/** Starts the hub app; `open`: a person's (`autobrowse hub`): its window shows behind the front app's. */
async function startApp(sock: string, open = false): Promise<void> {
  const exe = await liveBinary();
  // <app>/Contents/MacOS/overlay-host → the bundle's own pages
  const page = join(dirname(dirname(exe)), "Resources", "hub.html");
  // detached: the hub outlives the session that started it
  // cwd too: nothing of the hub's sits under ~/Documents
  spawn(exe, ["hub", sock, page, ...(open ? ["open"] : [])], {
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

/** One connection: resolves after the hub's `hello`, null when nobody answers. */
function dial(
  path: string,
  onEvent: (e: HostEvent) => void,
): Promise<({ s: Socket } & HubHello) | null> {
  return new Promise((resolve) => {
    const s = createConnection(path);
    let done = false;
    let hello: HubHello = { pid: 0, build: "" };
    const end = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!ok) s.destroy();
      resolve(ok ? { s, ...hello } : null);
    };
    const timer = setTimeout(() => end(false), 2_000);
    timer.unref();
    s.once("error", () => end(false));
    s.once("close", () => end(false));
    lines(s, (e) => {
      if (!done) {
        if (e.t === "hello" && e.v === HUB_VERSION) {
          hello = {
            pid: typeof e.pid === "number" ? e.pid : 0,
            build: typeof e.build === "string" ? e.build : "",
            ...(typeof e.on === "boolean" ? { on: e.on } : {}),
            ...(typeof e.attended === "number" ? { attended: e.attended } : {}),
          };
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
  // a run's start is a person's open: the window behind the front app, there to ⌘Tab to
  const start = opts.start ?? ((p: string) => startApp(p, !!opts.boot));
  const renew =
    opts.renew === undefined
      ? opts.sock
        ? null
        : (h: HubHello) => renewStale(h, { sock: path, log })
      : opts.renew;

  let sock: Socket | null = null;
  let pid = 0;
  let closed = false;
  let dialing: Promise<boolean> | null = null;
  let dialingBoot = false;
  let watcher: FSWatcher | null = null;
  let backstop: NodeJS.Timeout | null = null;
  let seekUntil = 0;
  let seeking = false;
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
      if (!existsSync(path)) markQuit(path);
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
      // a hub that answers is open: a person opened it, or a renew restarted it
      clearQuit(path);
      attach(got.s);
      if (add.lazy && renew) void renew(got).catch((e: Error) => log(`live hub: ${e.message}`));
      return true;
    };
    if (await tryOnce()) return true;
    if (!boot || closed) return false;
    if (existsSync(quitMark(path))) {
      log("live hub: quit by hand, so this run stays headless; `autobrowse hub` opens it");
      return false;
    }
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
    // a booting dial answers a boot ask; only a lazy one in flight earns a second, booting try
    const again = !!dialing && !dialingBoot;
    if (!dialing) {
      dialingBoot = boot;
      dialing = connect(boot).finally(() => {
        dialing = null;
      });
    }
    return dialing.then((ok) => (ok || !boot || closed || !again ? ok : ready(true)));
  };

  /**
   * A hub's socket appeared: dial until it answers. Its socket is there before it says hello
   * (AppKit launches first), and a later event while a dial is out would be lost.
   */
  const seek = () => {
    seekUntil = Date.now() + START_MS;
    if (seeking) return;
    seeking = true;
    void (async () => {
      while (!closed && !sock && Date.now() < seekUntil) {
        if (await ready(false)) break;
        await new Promise((r) => setTimeout(r, SEEK_EVERY_MS).unref());
      }
      seeking = false;
    })();
  };
  /** A lazy run: join when a hub's socket shows up. */
  const watchFor = () => {
    if (watcher || closed) return;
    try {
      watcher = watch(dirname(path), (_ev, name) => {
        if (name === basename(path)) seek();
      });
      watcher.unref();
    } catch (e) {
      log(`live hub: ${(e as Error).message}`);
    }
    backstop = setInterval(() => {
      if (!sock && existsSync(path)) void ready(false);
    }, BACKSTOP_MS);
    backstop.unref();
    // a socket made before the watch began
    if (existsSync(path)) seek();
  };
  const stopWatch = () => {
    watcher?.close();
    watcher = null;
    if (backstop) clearInterval(backstop);
    backstop = null;
  };

  if (add.lazy)
    void ready(!!opts.boot).then((ok) => {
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
      const raw = m.t === "open" ? { t: "url", url: m.url } : stripHtml(m);
      // notify off: the row still shows the ask; no toast, no hub start
      const quiet = raw.t === "attention" && !notifyOn();
      const out = quiet ? { ...raw, quiet } : raw;
      if (KEEP.has(out.t)) last.set(out.t, out);
      if (out.t === "calm") last.delete("attention");
      if (sock) write(out);
      // a person is asked for: a dead or missing hub starts
      else if (out.t === "attention" && !quiet) void ready(true);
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
  /** shown: a hub was up and shows its window; started: none was up; restarted: an older build was replaced */
  how: "shown" | "started" | "restarted";
  /** the hub up is from an older build (left up: no `restart`) */
  stale: boolean;
}

/**
 * A person's ask (`autobrowse hub`, designs/2026-11-25-live-view.md §Open by hand): the hub's window
 * shows behind the front app's and stays while it is open; it never takes focus. A hub up already is
 * asked over its socket; with `restart`, one from an older build quits first (its lazy runs rejoin
 * the new one; explore rows come back at their next ask).
 */
export async function openHub(
  opts: {
    restart?: boolean;
    sock?: string;
    /** puts the app in place, gives its stamp (tests: no bundle) */
    install?: () => Promise<string>;
    /** starts the app (tests: a fake hub) */
    start?: (sock: string) => Promise<void>;
  } = {},
): Promise<HubOpened> {
  if (process.platform !== "darwin" && !opts.sock)
    throw new Error("the live hub runs on macOS only");
  const want = await (opts.install ?? installApp)();
  const start = opts.start ?? ((p: string) => startApp(p, true));
  const path = opts.sock ?? hubSocket();
  const no = ownFolder(path);
  if (no) throw new Error(no);
  // a person's open: runs may start the hub again
  clearQuit(path);
  const up = await dial(path, () => undefined);
  const stale = !!up && up.build !== want;
  if (up && !(stale && opts.restart)) {
    // stale: the hub shows Update (WA-1546)
    const lines = [...(stale ? [{ t: "update", build: want }] : []), { t: "open" }];
    up.s.end(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
    return { how: "shown", stale };
  }
  if (up) await quit(up);
  await start(path);
  return { how: up ? "restarted" : "started", stale: false };
}

/** This package's build into the bundle; its stamp. */
async function installApp(): Promise<string> {
  await liveBinary();
  return stampOf(liveApp());
}

/**
 * A stale hub a person uses is never restarted under them: the new build goes into the bundle and
 * the hub shows Update; their click relaunches it (WA-1546).
 */
async function offerUpdate(
  path: string,
  build: string,
  install: () => Promise<string>,
): Promise<void> {
  if ((await install()) !== build) return;
  const up = await dial(path, () => undefined);
  up?.s.end(`${JSON.stringify({ t: "update", build })}\n`);
}

/** The hub on the line quits (SIGTERM); its runs rejoin the next. */
async function quit(up: { s: Socket; pid: number }): Promise<void> {
  up.s.destroy();
  if (!up.pid) return;
  process.kill(up.pid, "SIGTERM");
  const end = Date.now() + 5_000;
  while (Date.now() < end && alive(up.pid)) await new Promise((r) => setTimeout(r, 100));
  if (alive(up.pid)) throw new Error(`the old hub (pid ${up.pid}) did not quit`);
}

/** The front app's pid (`lsappinfo`); -1 when unknown. */
function frontPid(): Promise<number> {
  const ask = (args: string[]) =>
    new Promise<string>((res) =>
      execFile("lsappinfo", args, { timeout: 2_000 }, (e, out) => res(e ? "" : out)),
    );
  return ask(["front"]).then(async (asn) => {
    const id = asn.trim();
    if (!id) return -1;
    const m = /"pid"=(\d+)/.exec(await ask(["info", "-only", "pid", id]));
    return m ? Number(m[1]) : -1;
  });
}

/** In use: on screen, or a person's session in it; a hub before 12-01 says neither, so: the front app. */
async function inUse(h: HubHello, front: () => Promise<number>): Promise<boolean> {
  if (h.on !== undefined) return h.on || (h.attended ?? 0) > 0;
  const pid = await front();
  return pid < 0 || pid === h.pid;
}

let renewedAt = 0;

/**
 * A run of a later build (`buildAbove`) joined a stale hub: it restarts the hub behind the front
 * app, and every run rejoins (careers 12-01: a hub from before auto-open ran for hours). Never
 * while a person may look at it (`inUse`): then it logs. One run renews: a lock file, then a
 * second look; and once per `RENEW_EVERY_MS` per process.
 */
export async function renewStale(
  hello: HubHello,
  o: {
    sock?: string;
    log?: (line: string) => void;
    /** this package's build (tests: a stamp) */
    build?: () => Promise<string>;
    /** starts the new hub (tests: a fake) */
    start?: (sock: string) => Promise<void>;
    front?: () => Promise<number>;
    /** puts the app in place, gives its stamp (tests: no bundle) */
    install?: () => Promise<string>;
  } = {},
): Promise<"renewed" | "current" | "in use" | "skipped"> {
  if (Date.now() - renewedAt < RENEW_EVERY_MS) return "skipped";
  const path = o.sock ?? hubSocket();
  const log = o.log ?? (() => undefined);
  const front = o.front ?? frontPid;
  const mine = await (o.build ?? liveBuild)();
  if (!buildAbove(mine, hello.build)) return "current";
  renewedAt = Date.now();
  if (await inUse(hello, front)) {
    log(`live hub: pid ${hello.pid} runs an older build (${hello.build}); offered Update`);
    await offerUpdate(path, mine, o.install ?? installApp);
    return "in use";
  }
  const lock = `${path}.renew`;
  if (!takeLock(lock)) return "skipped";
  try {
    // another run may have renewed it, or a person opened it, since the first look
    const up = await dial(path, () => undefined);
    if (!up) return "skipped";
    if (!buildAbove(mine, up.build) || (await inUse(up, front))) {
      up.s.destroy();
      return "skipped";
    }
    await quit(up);
    await (o.start ?? ((p: string) => startApp(p, true)))(path);
    log(`live hub: restarted pid ${up.pid} (${up.build}) on ${mine}`);
    return "renewed";
  } finally {
    try {
      unlinkSync(lock);
    } catch {
      // gone
    }
  }
}

/** One holder at a time; a lock left by a run that died ages out after a minute. */
function takeLock(lock: string): boolean {
  for (let i = 0; i < 2; i++) {
    try {
      closeSync(openSync(lock, "wx", 0o600));
      return true;
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs < 60_000) return false;
        unlinkSync(lock);
      } catch {
        // gone since: try again
      }
    }
  }
  return false;
}

/** Tests: the next `renewStale` is not held back by the last one. */
export function resetRenew(): void {
  renewedAt = 0;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
