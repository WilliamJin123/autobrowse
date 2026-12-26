/**
 * Live view (designs/2026-11-25-live-view.md): a headless session shown in a background Mac app.
 * The session serves the viewer page and its socket on 127.0.0.1; the hub (`overlay-host hub`,
 * browser/live-hub) holds only the windows, the toast, the Dock and the clipboard. Chromium streams over CDP;
 * Firefox and WebKit (`browser/engines`) over `page.screencast`, with no page script: no
 * select menu, cursor or copy out (a binding outside an isolated world is visible to the page).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { basename } from "node:path";
import type { BrowserContext, CDPSession, Page, Request } from "playwright";
import { type WebSocket, WebSocketServer } from "ws";
import { notifyOn } from "../app/notify.js";
import type { HostEvent, OverlayHost } from "../explore/overlay-host.js";
import { addressSuggest, addressTarget } from "./address-suggest.js";
import { captureBusy, cdpScreenshot, takeShot, watchCaptures } from "./capture.js";
import { askDialogsWith, type DialogAnswer } from "./dialogs.js";
import { paceOf, setPace } from "./human/index.js";
import {
  type HubAdd,
  type HubKind,
  type HubLink,
  type HubOptions,
  hubJobOf,
  hubTopicOf,
  joinHub,
} from "./live-hub.js";
import { livePage } from "./live-pages.js";
import { type LiveTerm, liveTerms, termAsset } from "./live-term.js";
import { pageCdp } from "./page-cdp.js";
import { pageScript } from "./page-world.js";
import type { RunType } from "./run-type.js";
import { tabFocusOf } from "./tab-focus.js";

/** The isolated world the viewer's page script runs in: the page's own scripts never see it. */
const WORLD = "autobrowse-live";
const BINDING = "autobrowseLive";
const QUALITY = 75;
/** A real Mac Chrome's tab strip and toolbar: outer height = inner + this. */
const CHROME_TOP = 87;
/** Menu bar and Dock a window never covers. */
const SCREEN_TOP = 37;
/** A socket further behind than this skips frames, so lag never grows. */
const BACKLOG = 2_000_000;
/** A dialog the person never answers falls back to the default after this. */
const DIALOG_MS = 60_000;
/** Person input this recent makes a file chooser or a dialog theirs. */
const PERSON_MS = 10_000;
/**
 * A page whose main thread is busy (a JS loop) answers Page.enable, Runtime.* and
 * getLayoutMetrics only when it frees; screenshots and the cast still come (measured 12-01).
 * Nothing on the way to a view waits on it longer than this.
 */
const BUSY_MS = 2_000;
/** `p`, or undefined once `ms` pass; `p` runs on. */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<undefined>((ok) => {
      t = setTimeout(() => ok(undefined), ms);
      t.unref();
    }),
  ]);
}
/**
 * A Playwright screenshot (device scale, full page) resizes the cast surface for a moment;
 * the cast sends those frames (measured 12-03, WA-1550). Off-size frames this long: a real resize, kept.
 */
const OFF_KEEP_MS = 3_000;
/** No in-size frame this long after an off-size one: a still page, repainted from a screenshot. */
const OFF_REPAINT_MS = 300;
/** In-size frames dropped this long after a capture's surface comes back. */
const OFF_SETTLE_MS = 200;

/** A JPEG's pixel size from its SOF marker; null when none. */
export function jpegSize(b: Buffer): { w: number; h: number } | null {
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const m = b[i + 1] as number;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** A cast frame drawn from the view's own surface: CSS size within 1 px, pixels in its aspect. */
export function inSize(
  meta: { deviceWidth: number; deviceHeight: number },
  px: { w: number; h: number } | null,
  view: { w: number; h: number },
): { sized: boolean; aspect: boolean } {
  const dw = meta.deviceWidth;
  const dh = meta.deviceHeight;
  const sized = Math.abs(dw - view.w) <= 1 && Math.abs(dh - view.h) <= 1;
  // a stale bitmap: one size's pixels under the other's metadata
  const aspect = !!px && dh > 0 && px.h > 0 && Math.abs(px.w / px.h / (dw / dh) - 1) < 0.02;
  return { sized, aspect };
}

/** A site icon rides in the hub row as a data URL: bigger ones fall to the next choice. */
const ICON_MAX = 24 * 1024;
const ICON_LINKS = pageScript("live.iconLinks");
const PAINTED = pageScript("live.painted");

export type LiveViewTheme = "dark" | "light" | "system";

export interface LiveViewOptions {
  site: string;
  /** The viewer's look; default dark. */
  theme?: LiveViewTheme;
  /** The profile's user data dir: its History feeds the address field. */
  profileDir?: string | undefined;
  /** Google suggestions in the address field (`liveViewSuggest`); default on. */
  suggest?: boolean | undefined;
  /** Stream scale over CSS px (`liveViewScale`). */
  scale: number;
  /** The page's DPR (the fingerprint's); Chrome is launched with it forced. */
  dpr: number;
  /** The fingerprint's screen: the viewport never grows past it. */
  screen: { width: number; height: number };
  /** An emulated device's viewport (`ios`): kept whatever size the viewer is. */
  fixed?: { w: number; h: number } | undefined;
  /** A touch device (`ios`): a click lands as a tap; a mouse press means nothing to its pages. */
  touch?: boolean | undefined;
  /** The session's first page: ⌘W never closes it. */
  main: Page;
  /** Default the hub (`joinHub`); tests pass a fake. */
  host?: (why: (reason: string) => void) => Promise<OverlayHost | null>;
  /** The hub row: id (default site, pid and port), kind (default explore), pause and Bring back. */
  hub?: Partial<Pick<HubAdd, "id" | "kind" | "pausable" | "back">> | undefined;
  /** ⌘⇧O: the person asked for a real window; the tabs' URLs. */
  onWindow?: (urls: string[]) => Promise<string | null>;
  /** A watched run (a worker run, a flow): the person sees it, never drives it; the run sees no change. */
  readOnly?: boolean | undefined;
  /** No viewer for `ms` (none came, or the last one left): a watched run goes back to lazy. */
  onIdle?: { ms: number; fn: () => void } | undefined;
  /** The stored accounts of the provider whose sign-in page `url` is; null off one (`auth/sign-in-via.ts`). */
  accounts?: ((url: string) => Promise<SignInChoices | null>) | undefined;
  log?: (line: string) => void;
}

/** A provider's sign-in page: its stored accounts, names only (designs/2026-11-25-live-view.md §Logins by account). */
export interface SignInChoices {
  provider: string;
  /** The store key (`google@wren`) and its username; `own`: the session's own account, first. */
  accounts: readonly { key: string; user: string; own?: boolean }[];
}

/** The run that owns the session signs in on `page` as stored `account`: `signed-in`, `busy` or why not. */
export type SignInBy = (page: Page, provider: string, account: string) => Promise<string>;

/** A compiled workflow in a session: the hub row's step line. */
export interface LiveFlow {
  /** What drives it now; absent: a compiled workflow. */
  type?: Exclude<RunType, "explore"> | undefined;
  /** The flow id (`site/name`) or the workflow's name. */
  name: string;
  /** The caller's words for the run (`FlowRunner.run` `on.label`). */
  label?: string | undefined;
  /** The step about to run, from 1; absent for a hand-written flow. */
  step?: number | undefined;
  of?: number | undefined;
  /** That step's name, or the goal an agent repair step works on. */
  at?: string | undefined;
}

export interface LiveView {
  readonly port: number;
  /** Tests only: the socket's secret. */
  readonly token: string;
  /** The person moved the session to a window (⌘⇧O): its browser is closed. */
  readonly moved: boolean;
  /** The tabs' URLs at the move; empty before it. */
  readonly movedUrls: readonly string[];
  /** The profile's user data dir (`LiveViewOptions.profileDir`). */
  readonly profileDir: string | undefined;
  /**
   * Bring back: after ⌘⇧O the hub row stays ("In Chrome") and its Bring back runs `fn` once.
   * The row goes on the next `close()`.
   */
  onBack(fn: () => void): void;
  /** A reason: the toast, the Dock bounce, the banner. null takes them away. */
  person(why: string | null): void;
  /** The flow, workflow or repair step running in the session; null when none runs. */
  flow(f: LiveFlow | null): void;
  /** The account button's sign-in: the run that holds the session sets it; null when it lets go. */
  signInBy(fn: SignInBy | null): void;
  /** The overlay's host: the panel draws in the viewer, over the stream. */
  overlayHost(why: (reason: string) => void): Promise<OverlayHost | null>;
  /** The overlay's geometry: the viewport is the window. */
  geometry(page: Page): Promise<LiveGeometry | null>;
  /** The hub's Pause: true holds the agent, false lets it go, none flips it. */
  pause(held?: boolean): void;
  /** The task's Claude session beside the page (`browser/live-term`); null takes it away. A watched run has none. */
  terminal(t: LiveTerm | null): void;
  close(): Promise<void>;
}

export interface LiveGeometry {
  pid: number;
  windowId: number;
  bounds: { x: number; y: number; w: number; h: number };
  view: { outerW: number; outerH: number; innerW: number; innerH: number; dpr: number };
}

interface Tab {
  id: number;
  page: Page;
  /** null: no CDP (Firefox, WebKit); frames come from `page.screencast`. */
  cdp: CDPSession | null;
  title: string;
  /** The main frame loads (the strip's spinner). */
  loading: boolean;
  /** Where that load goes; `page.url()` stays about:blank until the first reply. */
  going: string;
  /** The isolated world's context in the main frame. */
  world: number | null;
  /** The main frame's CDP id. */
  frame: string;
  /** The site icon as a data URL; "" = none yet (the hub draws a letter tile). */
  icon: string;
  iconSeq: number;
  /** The tab whose page opened this one (a popup); the hub lists it right after. */
  opener: number | null;
  /** On a provider's sign-in page: its stored accounts (the account button). */
  choices: SignInChoices | null;
  /** Cast frames off the view's size since this time (0 = in size); see `castOk`. */
  offSince: number;
  /** The last off-size frame's time. */
  offLast: number;
  /** The first in-size frame after an off-size run (0 = none yet). */
  offBack: number;
  /** The repaint after an off-size run: one per run. */
  offRepaint: NodeJS.Timeout | null;
  /** A long off-size run: being judged, sized again once, or kept (the page's own size). */
  offLong: "" | "judging" | "resized" | "kept";
  /** Our own process's captures of this page running now (capture.ts): the cast holds. */
  held: number;
  /** Those captures started so far: a repaint that saw one start shoots again. */
  heldN: number;
  unwatch: () => void;
  /** Take our listeners off the page and its session. */
  offs: Array<() => void>;
}

/** The image type from the bytes; the server's Content-Type is often wrong for icons. */
export function imageType(b: Buffer): string | null {
  if (b.length < 4) return null;
  if (b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return "image/x-icon";
  if (b.toString("latin1", 0, 3) === "GIF") return "image/gif";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP")
    return "image/webp";
  const head = b.toString("utf8", 0, Math.min(b.length, 1024));
  return /<svg[\s>]/i.test(head) && !/<html/i.test(head) ? "image/svg+xml" : null;
}

/** In from the viewer. */
type ViewerMsg = { t: string; [k: string]: unknown };

/** One viewer socket: a hub pane or a window. */
interface View {
  ws: WebSocket;
  /** A split pane keeps its own tab; else it shows the session's front tab. */
  own: boolean;
  tab: Tab | null;
  /** A hub tile: frames capped to it (device px); the page keeps its size. */
  tile: { w: number; h: number } | null;
  /** The viewer says it is on screen. */
  on: boolean;
  /** The tab whose frames it has now; another tab, or none, gets that tab's last frame. */
  fed?: Tab | null;
}

/** Input a watched run drops: the person watches, the run drives. */
const BUSY = "A sign-in already runs in this session";

const INPUT = new Set([
  "mouse",
  "wheel",
  "key",
  "text",
  "copy",
  "cut",
  "select",
  "dialog",
  "new",
  "close",
  "go",
  "back",
  "forward",
  "reload",
  "window",
  "pause",
  "signin",
  "term-copy",
  "ghostty",
]);

const byContext = new WeakMap<BrowserContext, LiveView>();

/** The live view on a context, if one runs. */
export function liveViewOf(context: BrowserContext): LiveView | null {
  return byContext.get(context) ?? null;
}

/** The page script, in an isolated world of every frame; acts in the top one only. */
const PAGE_SCRIPT = pageScript("live.install", BINDING);

/** The viewer's size in CSS px, inside the fingerprint's screen. */
export function fitViewport(
  want: { w: number; h: number },
  screen: { width: number; height: number },
): { w: number; h: number } {
  return {
    w: Math.max(320, Math.min(Math.round(want.w), screen.width)),
    h: Math.max(240, Math.min(Math.round(want.h), screen.height - SCREEN_TOP - CHROME_TOP)),
  };
}

/** Stream frame size: CSS px × scale. */
export function streamSize(view: { w: number; h: number }, scale: number) {
  return { maxWidth: Math.round(view.w * scale), maxHeight: Math.round(view.h * scale) };
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function startLiveView(
  context: BrowserContext,
  opts: LiveViewOptions,
): Promise<LiveView> {
  const log = opts.log ?? ((l: string) => console.error(`autobrowse live: ${l}`));
  const job = hubJobOf();
  const topic = hubTopicOf();
  const token = randomBytes(32).toString("hex");
  const tabs: Tab[] = [];
  const views = new Map<WebSocket, View>();
  let nextId = 1;
  /** The session's front tab: what a view shows unless it keeps its own. */
  let shown: Tab | null = null;
  /** Tab → the stream it runs now (`maxWidth x maxHeight`). */
  const streaming = new Map<Tab, string>();
  /** The app may show us (its window is not hidden or covered). */
  let visible = false;
  const tabOf = (v: View): Tab | null => (v.own && v.tab && tabs.includes(v.tab) ? v.tab : shown);
  const looking = () => visible && [...views.values()].some((v) => v.on);
  let needs = "";
  let flowNow: LiveFlow | null = null;
  let moved = false;
  let movedUrls: string[] = [];
  /** Bring back is offered (`onBack`); the hub row outlives `close()` once moved. */
  let backFn: (() => void) | null = null;
  let rowKept = false;
  let closed = false;
  let personAt = 0;
  let view = opts.fixed ?? fitViewport({ w: 1280, h: 800 }, opts.screen);
  /** The page the overlay follows: drawn only while it is the shown tab. */
  let followed: Page | null = null;
  const send = (m: object) => {
    const s = JSON.stringify(m);
    for (const v of views.values()) v.ws.send(s);
  };
  /** To the views that show this tab. */
  const sendTab = (t: Tab, m: object) => {
    const s = JSON.stringify(m);
    for (const v of views.values()) if (tabOf(v) === t) v.ws.send(s);
  };

  // --- the app -------------------------------------------------------------
  let host: OverlayHost | null = null;
  /** The Claude terminal: its state, the strip, a pty per open panel. */
  const terms = liveTerms({ send, clip: (text) => host?.send({ t: "clip", text }), log });
  let hostDead = false;
  let starting: Promise<OverlayHost | null> | null = null;
  const picks = new Map<number, (paths: string[]) => void>();
  let pickN = 0;
  const onHost = (e: HostEvent) => {
    if (e.t === "visible" && typeof e.on === "boolean") {
      visible = e.on;
      void stream();
    } else if (e.t === "closed") {
      visible = false;
      void stream();
    } else if (e.t === "picked" && typeof e.id === "number") {
      picks.get(e.id)?.(Array.isArray(e.paths) ? e.paths.map(String) : []);
      picks.delete(e.id);
    } else if (e.t === "pause") {
      // the hub's row Pause, or Pause all
      hold(typeof e.held === "boolean" ? e.held : undefined);
    } else if (e.t === "pace") {
      // the hub's speed for this run, or Pace all (WA-1503)
      setPace(context, typeof e.k === "number" ? e.k : null);
      hub();
    } else if (e.t === "back" && moved && backFn) {
      const fn = backFn;
      backFn = null;
      fn();
    } else if (e.t === "tab" && typeof e.tab === "number") {
      // a tab line in the hub's sidebar
      const x = tabs.find((y) => y.id === e.tab);
      if (x) void show(x);
    } else if (e.t === "exit") {
      hostDead = true;
      visible = false;
      void stream();
    }
  };
  /** The hub link: one per live view, made on the first ask (the port is known by then). */
  let link: HubLink | null | undefined;
  const hubHost = async (why: (reason: string) => void): Promise<OverlayHost | null> => {
    link ??= joinHub(
      {
        id: opts.hub?.id ?? `${opts.site}:${process.pid}:${port}`,
        site: opts.site,
        kind: opts.hub?.kind ?? "explore",
        ...(opts.profileDir ? { profile: basename(opts.profileDir) } : {}),
        lazy: false,
        pausable: opts.hub?.pausable ?? !opts.readOnly,
        ...(opts.hub?.back ? { back: true } : {}),
        ...(job ? { job } : {}),
        ...(topic ? { topic } : {}),
      },
      { log },
    );
    if (!link) {
      why("the live hub is off on this machine");
      return null;
    }
    if (!(await link.ready(true))) {
      why("the live hub never answered");
      return null;
    }
    return link.host();
  };
  const app = (): Promise<OverlayHost | null> => {
    if (host && !hostDead) return Promise.resolve(host);
    if (starting) return starting;
    starting = (opts.host ?? hubHost)((r) => log(r)).then((h) => {
      starting = null;
      if (closed) {
        h?.close();
        return null;
      }
      host = h;
      hostDead = false;
      if (h) {
        h.on(onHost);
        h.send({ t: "open", url: `http://127.0.0.1:${port}/?k=${token}` });
        if (needs) h.send({ t: "attention", why: needs });
        rowKey = "";
        hub();
      }
      return h;
    });
    return starting;
  };

  // --- tabs and frames -------------------------------------------------------
  const tabList = () => {
    // each icon once (a session's tabs share a site); a tab names it by index, -1 = none
    const icons: string[] = [];
    const list = tabs.map((t) => {
      let ic = t.icon ? icons.indexOf(t.icon) : -1;
      if (t.icon && ic < 0) ic = icons.push(t.icon) - 1;
      return {
        id: t.id,
        title: t.title,
        url: t.page.url() === "about:blank" && t.loading && t.going ? t.going : t.page.url(),
        main: t.page === opts.main,
        loading: t.loading,
        ic,
      };
    });
    for (const v of views.values()) {
      const on = tabOf(v);
      v.ws.send(
        JSON.stringify({
          t: "tabs",
          tabs: list.map((x) => ({ ...x, on: x.id === on?.id })),
          icons,
          overlay: !!on && on.page === followed,
          accounts: on?.choices ?? null,
        }),
      );
    }
    hub();
  };
  // --- the account button (§Logins by account) ------------------------------
  let signer: SignInBy | null = null;
  /** The username a sign-in from the button runs as now. */
  let signingAs: string | null = null;
  /** A tab's stored accounts, asked again on each main-frame load. */
  const rechoose = (t: Tab) => {
    if (opts.readOnly || !opts.accounts) return;
    const url = t.page.url();
    void opts
      .accounts(url)
      .catch(() => null)
      .then((c) => {
        // a later load asks again
        if (t.page.url() !== url || !tabs.includes(t)) return;
        if (JSON.stringify(c) === JSON.stringify(t.choices)) return;
        t.choices = c;
        tabList();
      });
  };
  const signInAs = async (t: Tab, provider: string, a: { key: string; user: string }) => {
    if (!signer) return send({ t: "note", text: "No run owns this view: sign in by hand" });
    if (signingAs) return send({ t: "note", text: BUSY });
    // the page may have moved on since the list went out
    const now = await opts.accounts?.(t.page.url()).catch(() => null);
    if (now?.provider !== provider || !now.accounts.some((x) => x.key === a.key)) return;
    signingAs = a.user;
    send({ t: "signing", as: a.user });
    try {
      const got = await signer(t.page, provider, a.key);
      send({
        t: "note",
        text:
          got === "signed-in"
            ? `Signed in as ${a.user}`
            : got === "busy"
              ? BUSY
              : `Not signed in: ${got}`,
      });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      // the reason, then the way out (fresh-eye review 11-30)
      const reason = why.slice(0, 240).replace(/[.\s]+$/, "");
      send({ t: "note", text: `Could not sign in as ${a.user}: ${reason}. Sign in by hand.` });
    } finally {
      signingAs = null;
      send({ t: "signing", as: null });
    }
  };
  /** The hub row's tab lines; one copy of each icon (a session's tabs share a site). */
  const hubTabs = () => {
    const icons: string[] = [];
    const list = tabs.map((t) => {
      let ic = t.icon ? icons.indexOf(t.icon) : -1;
      if (t.icon && ic < 0) ic = icons.push(t.icon) - 1;
      return {
        id: t.id,
        title: t.title,
        url: t.page.url() === "about:blank" && t.going ? t.going : t.page.url(),
        opener: t.opener,
        on: t === shown,
        ic,
      };
    });
    return { tabs: list, icons };
  };
  /** The hub's row: the front tab's title and address. */
  let rowKey = "";
  const hub = () => {
    const url = shown?.page.url() ?? "";
    const row = {
      t: "state",
      title: shown?.title ?? "",
      url,
      needs,
      held: ov.held,
      agent: !!ov.html,
      pace: shown ? paceOf(shown.page) : 1,
      icon: shown?.icon ?? "",
      ...hubTabs(),
      ...(flowNow ? { flow: flowNow } : {}),
    };
    const key = JSON.stringify(row);
    if (key === rowKey) return;
    rowKey = key;
    host?.send(row);
  };

  /** Each casting tab's newest frame: a view that joins a still page sees it at once. */
  const lastFrame = new Map<Tab, Buffer>();
  const frame = (t: Tab, data: string | Buffer) => {
    if (!streaming.has(t)) return;
    const buf = typeof data === "string" ? Buffer.from(data, "base64") : data;
    lastFrame.set(t, buf);
    for (const v of views.values())
      if (v.on && tabOf(v) === t && v.ws.bufferedAmount < BACKLOG) {
        v.ws.send(buf);
        v.fed = t;
      }
  };
  /** A view new to its tab gets the tab's newest frame; the cast sends only on change. */
  const feed = () => {
    for (const v of views.values()) {
      const t = tabOf(v);
      if (!v.on || !t || v.fed === t || !streaming.has(t)) continue;
      const b = lastFrame.get(t);
      if (b) {
        v.ws.send(b);
        v.fed = t;
      }
    }
  };

  /** Casts and resizes run one at a time, in order. */
  let streamQ: Promise<void> = Promise.resolve();
  /** The size the views last asked for; `view` takes it inside the stream queue. */
  let wanted = view;
  /**
   * One queue job: casts stop, every tab resizes, casts restart. A capture in flight while the
   * metrics change brings the old size back (page at 1280 under a 510 view) or keeps the old paint.
   */
  const resize = (): Promise<void> => {
    streamQ = streamQ.then(async () => {
      if (wanted.w === view.w && wanted.h === view.h) return;
      for (const t of streaming.keys()) await stopCast(t);
      streaming.clear();
      castSize.clear();
      view = wanted;
      await Promise.all(tabs.map(sizeTab));
      // one size for frames, clicks and overlay; the overlay re-places on `moved`
      send({ t: "view", w: view.w, h: view.h });
      for (const fn of ov.fns) fn({ t: "moved" } as HostEvent);
    });
    return stream();
  };
  const stopCast = async (t: Tab) => {
    if (t.cdp) await t.cdp.send("Page.stopScreencast").catch(() => undefined);
    else await t.page.screencast.stop().catch(() => undefined);
  };

  /** Frames flow for each tab a view shows, while that view is on screen; the size its biggest view needs. */
  const stream = (): Promise<void> => {
    streamQ = streamQ.then(async () => {
      const full = streamSize(view, opts.scale);
      const want = new Map<Tab, { maxWidth: number; maxHeight: number }>();
      if (visible && !closed)
        for (const v of views.values()) {
          const t = tabOf(v);
          if (!t || !v.on) continue;
          const cap = v.tile
            ? {
                maxWidth: Math.min(full.maxWidth, Math.round(v.tile.w)),
                maxHeight: Math.min(full.maxHeight, Math.round(v.tile.h)),
              }
            : full;
          const had = want.get(t);
          want.set(t, {
            maxWidth: Math.max(had?.maxWidth ?? 0, cap.maxWidth),
            maxHeight: Math.max(had?.maxHeight ?? 0, cap.maxHeight),
          });
        }
      for (const [t, key] of streaming) {
        const w = want.get(t);
        if (w && `${w.maxWidth}x${w.maxHeight}` === key) {
          want.delete(t);
          continue;
        }
        streaming.delete(t);
        castSize.delete(t);
        await stopCast(t);
      }
      for (const [t, size] of want) {
        if (!tabs.includes(t)) continue;
        streaming.set(t, `${size.maxWidth}x${size.maxHeight}`);
        castSize.set(t, size);
        if (!t.cdp) await castFrames(t, size);
        else await startCast(t, t.cdp, size);
      }
      feed();
    });
    return streamQ;
  };
  /** Tab → the size its cast runs at. */
  const castSize = new Map<Tab, { maxWidth: number; maxHeight: number }>();
  /** One screenshot of the view (base64 JPEG), or null; through the page's capture gate. */
  const viewShot = async (
    t: Tab,
    cdp: CDPSession,
    size: { maxWidth: number; maxHeight: number },
  ) => {
    const shot = await within(
      cdpScreenshot(
        t.page,
        cdp,
        {
          format: "jpeg",
          quality: QUALITY,
          clip: {
            x: 0,
            y: 0,
            width: view.w,
            height: view.h,
            scale: Math.min(1, size.maxWidth / (view.w * opts.scale)) * (opts.scale / opts.dpr),
          },
        },
        "live",
      ),
      BUSY_MS,
    );
    return shot ?? null;
  };
  /** The page's layout viewport is the view's size. */
  const surfaceInSize = async (cdp: CDPSession) => {
    const m = await within(
      cdp.send("Page.getLayoutMetrics").catch(() => null),
      BUSY_MS,
    );
    const vp = m?.cssLayoutViewport;
    return (
      !!vp && Math.abs(vp.clientWidth - view.w) <= 1 && Math.abs(vp.clientHeight - view.h) <= 1
    );
  };
  /**
   * After the last off-size frame: a still page sends no more, so its last frame stays off.
   * Shoot the view once the surface is back in size.
   */
  const offRepaint = (t: Tab) => {
    if (t.offRepaint) clearTimeout(t.offRepaint);
    t.offRepaint = setTimeout(async () => {
      t.offRepaint = null;
      const size = castSize.get(t);
      if (!t.offSince || !t.cdp || !size || closed) return;
      if (Date.now() - t.offSince > OFF_KEEP_MS) return; // resized on purpose: its frames show it
      if (captureBusy(t.page)) return; // its end repaints
      const cdp = t.cdp;
      if (!(await surfaceInSize(cdp))) {
        offRepaint(t); // another process's capture still runs
        return;
      }
      const t0 = Date.now();
      const n0 = t.heldN;
      const shot = await viewShot(t, cdp, size);
      if (!t.offSince || castSize.get(t) !== size || closed) return;
      // another capture began meanwhile (ours, or another process's: its frames came during ours)
      if (!shot || t.heldN !== n0 || t.offLast >= t0 || !(await surfaceInSize(cdp))) {
        offRepaint(t);
        return;
      }
      t.offSince = 0;
      frame(t, shot);
    }, OFF_REPAINT_MS);
  };
  /**
   * Off size past OFF_KEEP_MS. Page at the view's size: our window drifted wider (bounds set
   * after the override), so size the tab again. Page at its own size: resized on purpose, kept.
   */
  const offJudge = async (t: Tab) => {
    const cdp = t.cdp;
    if (!cdp) return;
    if (await surfaceInSize(cdp)) {
      log(`cast: surface off the view, sizing the tab again: ${t.page.url().slice(0, 120)}`);
      streamQ = streamQ.then(() => sizeTab(t));
      await streamQ;
      t.offSince = Date.now();
      t.offLong = "resized";
      offRepaint(t);
      return;
    }
    t.offLong = "kept";
  };
  /** An off-size cast frame (another capture resized the surface): false = drop it. */
  const castOk = (t: Tab, meta: { deviceWidth: number; deviceHeight: number }, buf: Buffer) => {
    const px = jpegSize(buf);
    const { sized, aspect } = inSize(meta, px, view);
    const now = Date.now();
    if (t.held) return false;
    if (sized && aspect) {
      // the capture's restore draws a few half-done frames (old scale, a black rest; measured):
      // none in its first OFF_SETTLE_MS, the repaint covers a still page
      if (t.offSince) {
        if (!t.offBack) t.offBack = now;
        if (now - t.offBack < OFF_SETTLE_MS || now - t.offLast < OFF_REPAINT_MS) return false;
      }
      t.offSince = 0;
      t.offBack = 0;
      t.offLong = "";
      return true;
    }
    t.offLast = now;
    t.offBack = 0;
    if (!t.offSince) {
      t.offSince = now;
      log(
        `cast: off-size frame ${meta.deviceWidth}x${meta.deviceHeight} (jpeg ${px?.w}x${px?.h}), view ${view.w}x${view.h}: ${t.page.url().slice(0, 120)}`,
      );
    }
    if (now - t.offSince > OFF_KEEP_MS) {
      if (!t.offLong) {
        t.offLong = "judging";
        void offJudge(t);
      } else if (t.offLong === "resized") t.offLong = "kept"; // sizing did not take: show it as it is
    }
    if (t.offLong === "kept" && aspect) return true;
    offRepaint(t);
    return false;
  };
  const startCast = async (
    t: Tab,
    cdp: CDPSession,
    size: { maxWidth: number; maxHeight: number },
  ) => {
    // a static page sends no frame: one screenshot first, after the paint a resize owes.
    // A busy page never holds the cast: the queue moves on after BUSY_MS
    await within(
      cdp
        // biome-ignore lint/plugin: the expression is pageScript("live.painted"), from src/page
        .send("Runtime.evaluate", { expression: PAINTED, awaitPromise: true })
        .catch(() => undefined),
      BUSY_MS,
    );
    // a capture runs: the cast holds and its end repaints
    const shot = captureBusy(t.page) ? null : await viewShot(t, cdp, size);
    if (shot) frame(t, shot);
    await cdp
      .send("Page.startScreencast", { format: "jpeg", quality: QUALITY, ...size })
      .catch((e: Error) => log(`screencast: ${e.message.split("\n")[0]}`));
  };

  /** No CDP: Playwright's screencast, same JPEG frames; a screenshot first for a static page. */
  const castFrames = async (t: Tab, size: { maxWidth: number; maxHeight: number }) => {
    const shot = await takeShot(
      t.page,
      { type: "jpeg", quality: QUALITY, scale: "css" },
      "live",
    ).catch(() => null);
    if (shot) frame(t, shot);
    await t.page.screencast
      .start({
        onFrame: (f) => frame(t, f.data),
        size: { width: size.maxWidth, height: size.maxHeight },
        quality: QUALITY,
      })
      .catch((e: Error) => log(`screencast: ${e.message.split("\n")[0]}`));
  };

  /** The tabs a person sees stay visible to their pages, as a second window would (tab-focus). A watched run: no change. */
  const viewed = new Set<Tab>();
  const syncViewed = () => {
    const focus = opts.readOnly ? undefined : tabFocusOf(context);
    const now = new Set<Tab>(shown ? [shown] : []);
    for (const v of views.values()) {
      const t = tabOf(v);
      if (t) now.add(t);
    }
    for (const t of viewed) if (!now.has(t)) void focus?.view(t.page, false);
    for (const t of now) if (!viewed.has(t)) void focus?.view(t.page, true);
    viewed.clear();
    for (const t of now) viewed.add(t);
  };
  const show = async (t: Tab) => {
    if (shown === t) return;
    shown = t;
    syncViewed();
    tabList();
    await stream();
  };
  /** A split pane's own tab. */
  const showIn = async (v: View, t: Tab) => {
    if (v.tab === t) return;
    v.tab = t;
    syncViewed();
    tabList();
    await stream();
  };

  /** Viewport, screen and window, as a real window of this size reports them. */
  const sizeTab = async (t: Tab) => {
    if (opts.fixed) return; // the device's own viewport, set at launch
    await t.page.setViewportSize({ width: view.w, height: view.h }).catch(() => undefined);
    if (!t.cdp) return;
    // window first: Chrome clamps it to 500 px wide, and bounds set after the override widen the cast surface past the view
    const w = await t.cdp.send("Browser.getWindowForTarget").catch(() => null);
    if (w)
      await t.cdp
        .send("Browser.setWindowBounds", {
          windowId: w.windowId,
          bounds: { width: view.w, height: view.h + CHROME_TOP },
        })
        .catch(() => undefined);
    // Playwright's resize sets screen to the viewport: put the fingerprint's back
    await t.cdp
      .send("Emulation.setDeviceMetricsOverride", {
        width: view.w,
        height: view.h,
        deviceScaleFactor: opts.dpr,
        mobile: false,
        screenWidth: opts.screen.width,
        screenHeight: opts.screen.height,
      })
      .catch(() => undefined);
  };

  /** Main-frame documents per tab: a world made for an older one is dropped. */
  const docs = new WeakMap<Tab, number>();
  const worldOf = async (t: Tab): Promise<number | null> => {
    if (t.world) return t.world;
    const doc = docs.get(t) ?? 0;
    const cdp = t.cdp;
    if (!cdp) return null;
    const tree = await cdp.send("Page.getFrameTree").catch(() => null);
    if (!tree) return null;
    t.frame = tree.frameTree.frame.id;
    const w = await cdp
      .send("Page.createIsolatedWorld", { frameId: t.frame, worldName: WORLD })
      .catch(() => null);
    if (!w) return null;
    // a binding per context reports with Runtime off (Runtime.enable is a bot tell)
    await cdp
      .send("Runtime.addBinding", { name: BINDING, executionContextId: w.executionContextId })
      .catch(() => undefined);
    await cdp
      // biome-ignore lint/plugin: the expression is pageScript("live.install"), from src/page
      .send("Runtime.evaluate", { expression: PAGE_SCRIPT, contextId: w.executionContextId })
      .catch(() => undefined);
    // a navigation meanwhile: this world is gone with its document
    if ((docs.get(t) ?? 0) !== doc) return null;
    t.world = w.executionContextId;
    return t.world;
  };

  /** Icon URL → data URL ("" = unusable): one load per icon per session. */
  const icons = new Map<string, Promise<string>>();
  /** Chrome's own network stack (its TLS, its cache), as a tab's own icon fetch; first-party cookies still go (measured). */
  const loadIcon = async (cdp: CDPSession, frameId: string, url: string): Promise<string> => {
    const r = await cdp
      .send("Network.loadNetworkResource", {
        frameId,
        url,
        options: { disableCache: false, includeCredentials: false },
      })
      .catch(() => null);
    const res = r?.resource;
    const stream = res?.stream;
    if (!stream) return "";
    try {
      if (!res.success || (res.httpStatusCode ?? 0) >= 400) return "";
      const parts: Buffer[] = [];
      let n = 0;
      for (;;) {
        const c = await cdp.send("IO.read", { handle: stream, size: 16384 });
        const b = Buffer.from(c.data, c.base64Encoded ? "base64" : "utf8");
        parts.push(b);
        n += b.length;
        if (n > ICON_MAX) return "";
        if (c.eof) break;
      }
      const buf = Buffer.concat(parts);
      const type = imageType(buf);
      return type ? `data:${type};base64,${buf.toString("base64")}` : "";
    } catch {
      return "";
    } finally {
      void cdp.send("IO.close", { handle: stream }).catch(() => undefined);
    }
  };
  /** The front tab's site icon for the hub row: the page's link, else /favicon.ico. */
  const reicon = async (t: Tab) => {
    const seq = ++t.iconSeq;
    const cdp = t.cdp;
    const url = t.page.url();
    if (!cdp || !/^https?:/.test(url)) return;
    // a watched run nobody looked at has no page script: /favicon.ico only
    const world = t.world ?? (opts.readOnly ? null : await worldOf(t));
    const hrefs: string[] = [];
    if (world) {
      const r = await cdp
        // biome-ignore lint/plugin: the expression is pageScript("live.iconLinks"), from src/page
        .send("Runtime.evaluate", { expression: ICON_LINKS, contextId: world, returnByValue: true })
        .catch(() => null);
      const v: unknown = r?.result.value;
      if (Array.isArray(v))
        for (const h of v) if (typeof h === "string" && /^https?:/.test(h)) hrefs.push(h);
    }
    hrefs.splice(3);
    hrefs.push(new URL("/favicon.ico", url).href);
    if (!t.frame) {
      const tree = await cdp.send("Page.getFrameTree").catch(() => null);
      if (tree) t.frame = tree.frameTree.frame.id;
    }
    let icon = "";
    for (const h of new Set(hrefs)) {
      let p = icons.get(h);
      if (!p) {
        p = loadIcon(cdp, t.frame, h);
        icons.set(h, p);
      }
      icon = await p;
      if (icon) break;
    }
    if (seq !== t.iconSeq || closed || icon === t.icon) return;
    t.icon = icon;
    // the viewer's tab strip and the hub row both show it; tabList ends in hub()
    tabList();
  };

  const onBinding = (t: Tab, payload: string) => {
    let m: ViewerMsg;
    try {
      m = JSON.parse(payload) as ViewerMsg;
    } catch {
      return;
    }
    if (m.t === "copy" && typeof m.text === "string" && m.text) {
      host?.send({ t: "clip", text: m.text });
      return;
    }
    if (m.t === "select" || m.t === "cursor") sendTab(t, m);
  };

  /** Chromium: CDP frames, and the page script in an isolated world (select menu, cursor, copy). */
  const attachCdp = async (t: Tab, cdp: CDPSession) => {
    const hear = ((name: "close", fn: () => void) => {
      t.offs.push(() => cdp.off(name, fn));
      return cdp.on(name, fn);
    }) as CDPSession["on"];
    hear("Page.screencastFrame", (f) => {
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined);
      const buf = Buffer.from(f.data, "base64");
      if (castOk(t, f.metadata, buf)) frame(t, buf);
    });
    hear("Runtime.bindingCalled", (b) => {
      if (b.name === BINDING) onBinding(t, b.payload);
    });
    // a new document is a new world: bind it again (the script ran there at its start)
    hear("Page.frameNavigated", ({ frame: f }) => {
      if (f.parentId) return;
      t.frame = f.id;
      t.world = null;
      docs.set(t, (docs.get(t) ?? 0) + 1);
      if (!opts.readOnly) void worldOf(t);
    });
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: PAGE_SCRIPT,
        worldName: WORLD,
      }),
    ]).catch((e: Error) => log(`tab setup: ${e.message.split("\n")[0]}`));
    if (!opts.readOnly) void worldOf(t);
  };

  /** A tab is set up after an await: `new` waits on this to show it. */
  const adding = new WeakMap<Page, Promise<void>>();
  const add = async (page: Page) => {
    if (closed || tabs.some((t) => t.page === page)) return;
    // a navigation that starts before the tab is set up: still a spinner
    let early = "";
    const navStart = (r: Request) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) early = r.url();
    };
    page.on("request", navStart);
    // no CDP (Firefox, WebKit): frames and input still work; the page script stays off
    const cdp = await context.newCDPSession(page).catch(() => null);
    page.off("request", navStart);
    // a popup can close while its session is made: its `close` is past, so nothing would drop the tab
    if (closed || page.isClosed() || tabs.some((t) => t.page === page)) return;
    const t: Tab = {
      id: nextId++,
      page,
      cdp,
      title: "",
      loading: !!early,
      going: early,
      world: null,
      frame: "",
      icon: "",
      iconSeq: 0,
      opener: null,
      choices: null,
      offSince: 0,
      offLast: 0,
      offBack: 0,
      offRepaint: null,
      offLong: "",
      held: 0,
      heldN: 0,
      unwatch: () => undefined,
      offs: [],
    };
    tabs.push(t);
    // our listeners on the page, off again at `close`: the run outlives a view
    const hear = ((name: "close", fn: () => void) => {
      if (closed) return page;
      t.offs.push(() => page.off(name, fn));
      return page.on(name, fn);
    }) as Page["on"];
    // a capture resizes the surface for a moment: hold the cast, then repaint as after an off-size run
    t.unwatch = watchCaptures(page, (on, by) => {
      if (by === "live" || closed) return;
      if (on) {
        t.held++;
        t.heldN++;
        return;
      }
      t.held = Math.max(0, t.held - 1);
      if (t.held) return;
      const now = Date.now();
      t.offSince = now;
      t.offLast = now;
      t.offBack = 0;
      t.offLong = "";
      offRepaint(t);
    });
    // listeners before any await: a tab still loading holds `sizeTab` until its load ends
    hear("close", () => {
      tabs.splice(tabs.indexOf(t), 1);
      lastFrame.delete(t);
      if (t.offRepaint) clearTimeout(t.offRepaint);
      t.unwatch();
      for (const v of views.values()) if (v.tab === t) v.tab = null;
      if (shown === t) {
        shown = null;
        const next = tabs.at(-1);
        if (next) void show(next);
      }
      syncViewed();
      void stream();
      tabList();
    });
    const retitle = () =>
      void page
        .title()
        .catch(() => "")
        .then((raw) => {
          // Chromium names a first load "Loading <url>"; the viewer shows the bare address
          const title = page.url() === "about:blank" && raw.startsWith("Loading ") ? "" : raw;
          if (title === t.title) return;
          t.title = title;
          tabList();
        });
    hear("request", (r) => {
      if (!r.isNavigationRequest() || r.frame() !== page.mainFrame()) return;
      t.going = r.url();
      if (t.loading) return;
      t.loading = true;
      tabList();
    });
    hear("requestfailed", (r) => {
      if (!r.isNavigationRequest() || r.frame() !== page.mainFrame() || !t.loading) return;
      t.loading = false;
      tabList();
    });
    // a 204 or a download never loads: the spinner stops on the reply
    hear("response", (r) => {
      const q = r.request();
      if (!t.loading || !q.isNavigationRequest() || q.frame() !== page.mainFrame()) return;
      if (
        r.status() === 204 ||
        r.status() === 205 ||
        /attachment/i.test(r.headers()["content-disposition"] ?? "")
      ) {
        t.loading = false;
        tabList();
      }
    });
    hear("domcontentloaded", retitle);
    hear("domcontentloaded", () => void reicon(t));
    hear("load", () => {
      t.loading = false;
      retitle();
    });
    hear("framenavigated", (fr) => {
      if (fr !== page.mainFrame()) return;
      retitle();
      rechoose(t);
    });
    retitle();
    // a busy page answers its setup late: the view comes up without waiting on it
    if (cdp) await within(attachCdp(t, cdp), BUSY_MS);
    hear("filechooser", (fc) => {
      // the agent's own chooser stays the agent's; the person's opens the Mac panel
      if (opts.readOnly || Date.now() - personAt > PERSON_MS) return;
      void pick(fc.isMultiple()).then((files) =>
        files.length ? fc.setFiles(files).catch(() => undefined) : undefined,
      );
    });
    // a watched run gets no page script until the person looks (select menus, cursor)
    if (!opts.readOnly) void worldOf(t);
    rechoose(t);
    // a tab that loaded before we came (a watched run, the first page): its icon now
    void reicon(t);
    hear("download", (d) => send({ t: "note", text: `Downloaded ${d.suggestedFilename()}` }));
    await sizeTab(t);
    // the first tab, and what a page opened (an OAuth popup): shown at once. Our own
    // background tabs (read tabs, the held tab) join the strip without taking the view.
    const opener = await page.opener().catch(() => null);
    t.opener = tabs.find((x) => x.page === opener)?.id ?? null;
    // it closed while it was sized: its `close` took the tab away
    if (page.isClosed()) return;
    // a watched run: the tab the agent acts in comes first
    const front = opts.readOnly ? (tabFocusOf(context)?.active() ?? opts.main) : null;
    if (!shown || opener || page === front) await show(t);
    else tabList();
  };

  const pick = async (multiple: boolean): Promise<string[]> => {
    const h = await app();
    if (!h) return [];
    const id = ++pickN;
    return new Promise((resolve) => {
      picks.set(id, resolve);
      h.send({ t: "pick", id, multiple });
    });
  };

  // --- dialogs ---------------------------------------------------------------
  const dialogs = new Map<number, (a: DialogAnswer | null) => void>();
  let dialogN = 0;
  // a watched run keeps its own dialog answers
  if (!opts.readOnly)
    askDialogsWith(context, async (d) => {
      // nobody looks: the default, as before
      if (!looking() && !needs && Date.now() - personAt > PERSON_MS) return null;
      const id = ++dialogN;
      return new Promise<DialogAnswer | null>((resolve) => {
        const timer = setTimeout(() => {
          dialogs.delete(id);
          send({ t: "dialog-gone", id });
          resolve(null);
        }, DIALOG_MS);
        timer.unref();
        dialogs.set(id, (a) => {
          clearTimeout(timer);
          dialogs.delete(id);
          resolve(a);
        });
        send({ t: "dialog", id, type: d.type, message: d.message, value: d.defaultValue ?? "" });
      });
    });

  // --- input -----------------------------------------------------------------
  /** One input at a time: Playwright's keyboard holds modifier state. */
  let inputQ: Promise<unknown> = Promise.resolve();
  const queue = (fn: () => Promise<unknown>) => {
    inputQ = inputQ.then(fn).catch(() => undefined);
  };
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const button = (v: unknown): "left" | "right" | "middle" =>
    v === "right" || v === "middle" ? v : "left";

  const suggester = addressSuggest({
    profileDir: opts.profileDir ?? null,
    google: opts.suggest ?? true,
  });

  const onViewer = (m: ViewerMsg, from: WebSocket) => {
    const v = views.get(from);
    if (!v) return;
    if (opts.readOnly && INPUT.has(m.t)) return;
    const t = tabOf(v);
    const page = t?.page;
    switch (m.t) {
      case "term-copy":
        terms.copy(m.text);
        return;
      case "ghostty":
        void terms.ghostty().then((r) => {
          if (from.readyState === from.OPEN) from.send(JSON.stringify({ t: "ghostty", ...r }));
        });
        return;
      // a split pane: its own tab, the first one the front pane does not show
      case "own":
        v.own = true;
        void showIn(v, tabs.find((x) => x !== shown) ?? shown ?? (tabs[0] as Tab));
        return;
      case "cap":
        v.tile = m.off ? null : { w: num(m.w), h: num(m.h) };
        void stream();
        return;
      case "size": {
        // a hub pane (a tile) never resizes the run; only a window of its own does
        if (opts.fixed || v.tile) return;
        const next = fitViewport({ w: num(m.w), h: num(m.h) }, opts.screen);
        if (next.w === wanted.w && next.h === wanted.h) return;
        wanted = next;
        void resize();
        return;
      }
      case "visible":
        if (typeof m.on === "boolean") {
          v.on = m.on;
          if (!m.on) v.fed = null;
          void stream();
        }
        return;
      case "mouse": {
        if (!page) return;
        personAt = Date.now();
        const x = num(m.x);
        const y = num(m.y);
        const o = { button: button(m.button), clickCount: Math.max(1, num(m.clickCount)) };
        if (opts.touch) {
          if (m.type === "up" && o.button === "left") queue(() => page.touchscreen.tap(x, y));
          return;
        }
        queue(async () => {
          await page.mouse.move(x, y);
          if (m.type === "down") await page.mouse.down(o);
          else if (m.type === "up") await page.mouse.up(o);
        });
        return;
      }
      case "wheel":
        if (!page) return;
        personAt = Date.now();
        queue(async () => {
          await page.mouse.move(num(m.x), num(m.y));
          await page.mouse.wheel(num(m.dx), num(m.dy));
        });
        return;
      case "key": {
        if (!page) return;
        personAt = Date.now();
        const key = str(m.key);
        if (!key) return;
        queue(async () => {
          if (m.type === "up") return page.keyboard.up(key).catch(() => undefined);
          // a key Playwright's layout lacks (é from ⌥e, emoji): text only
          return page.keyboard
            .down(key)
            .catch(() => (key.length <= 2 ? page.keyboard.insertText(key) : undefined));
        });
        return;
      }
      case "text":
        if (!page || !str(m.text)) return;
        personAt = Date.now();
        queue(() => page.keyboard.insertText(str(m.text)));
        return;
      case "copy":
      case "cut":
        if (!page) return;
        queue(() => page.keyboard.press(m.t === "copy" ? "Meta+KeyC" : "Meta+KeyX"));
        return;
      case "select": {
        if (!t) return;
        const i = Math.trunc(num(m.i));
        void worldOf(t).then((ctx) =>
          ctx && t.cdp
            ? t.cdp
                // biome-ignore lint/plugin: the expression is pageScript("live.pick"), from src/page
                .send("Runtime.evaluate", {
                  expression: pageScript("live.pick", i),
                  contextId: ctx,
                })
                .catch(() => undefined)
            : undefined,
        );
        return;
      }
      case "dialog":
        dialogs.get(num(m.id))?.({
          accept: m.accept === true,
          ...(typeof m.text === "string" ? { text: m.text } : {}),
        });
        return;
      // the account button: a key from the list this tab was sent, never a secret
      case "signin": {
        const c = t?.choices;
        const a = c?.accounts.find((x) => x.key === str(m.account));
        if (!t || !c || !a || c.provider !== str(m.provider)) return;
        personAt = Date.now();
        void signInAs(t, c.provider, a);
        return;
      }
      case "tab": {
        const x = tabs.find((y) => y.id === num(m.id));
        if (x) void (v.own ? showIn(v, x) : show(x));
        return;
      }
      case "new":
        personAt = Date.now();
        void context
          .newPage()
          .then(async (p) => {
            await adding.get(p);
            const x = tabs.find((y) => y.page === p);
            if (x) await (v.own ? showIn(v, x) : show(x));
          })
          .catch(() => undefined);
        return;
      case "close": {
        const x = tabs.find((y) => y.id === num(m.id));
        // the session's own page stays: the agent works in it
        if (x && x.page !== opts.main) void x.page.close().catch(() => undefined);
        return;
      }
      case "go": {
        const u = addressTarget(str(m.url));
        if (page && u) void page.goto(u).catch(() => undefined);
        return;
      }
      // the address field's list: only the asker gets it; a stale id is dropped there
      case "suggest": {
        const id = num(m.id);
        void suggester
          .suggest(str(m.q).slice(0, 500))
          .then((r) => {
            if (from.readyState === 1) from.send(JSON.stringify({ t: "suggest", id, ...r }));
          })
          .catch(() => undefined);
        return;
      }
      case "back":
        if (page) void page.goBack().catch(() => undefined);
        return;
      case "forward":
        if (page) void page.goForward().catch(() => undefined);
        return;
      case "reload":
        if (page) void page.reload().catch(() => undefined);
        return;
      case "window":
        void toWindow();
        return;
      // ⌃⌥P: as the headed host's global key, and the panel's Pause
      case "pause":
        personAt = Date.now();
        hold();
        return;
      case "overlay-ready":
        ov.loaded = true;
        for (const js of ov.queue) send({ t: "ov-js", js });
        ov.queue = [];
        // a viewer that joined late has a blank panel: the overlay draws it whole again
        for (const fn of ov.fns) fn({ t: "reloaded" });
        return;
      case "overlay": {
        // the panel's post: the native host's ipc, minus what only a window needs
        const {
          t: _,
          rect: _r,
          pop: _p,
          key: _k,
          ...rest
        } = (m.m ?? {}) as Record<string, unknown>;
        if (Object.keys(rest).length) for (const fn of ov.fns) fn({ t: "js", ...rest });
        return;
      }
    }
  };

  const toWindow = async () => {
    if (!opts.onWindow || moved) return;
    send({ t: "moving" });
    const urls = tabs.map((t) => t.page.url()).filter((u) => /^https?:/.test(u));
    // moved before the browser closes: its context's close finds the session moved
    moved = true;
    movedUrls = urls;
    rowKept = !!backFn;
    const refused = await opts.onWindow(urls).catch((e: Error) => e.message);
    if (refused) {
      moved = false;
      movedUrls = [];
      rowKept = false;
      send({ t: "note", text: refused });
      send({ t: "moving", off: true });
      return;
    }
    if (rowKept) host?.send({ t: "moved", back: true });
  };

  // --- the overlay, drawn in the viewer --------------------------------------
  const ov = {
    html: "",
    shown: true,
    loaded: false,
    queue: [] as string[],
    fns: [] as Array<(e: HostEvent) => void>,
    held: false,
  };
  const overlayHost = async (): Promise<OverlayHost | null> => {
    const h = await app();
    ov.fns = [];
    const adapter: OverlayHost = {
      ...(h?.pid ? { pid: h.pid } : {}),
      send(o) {
        switch (o.t) {
          case "html":
            ov.html = String(o.html ?? "");
            ov.loaded = false;
            ov.queue = [];
            send({ t: "ov-html", html: ov.html });
            send(ov.html ? { t: "agent", held: ov.held } : { t: "agent", off: true });
            hub();
            return;
          case "js":
            if (ov.loaded && views.size) send({ t: "ov-js", js: String(o.js ?? "") });
            else if (ov.queue.push(String(o.js ?? "")) > 500) ov.queue.shift();
            return;
          // the stream is the window: found at once
          case "target":
            queueMicrotask(() => {
              for (const fn of ov.fns) fn({ t: "found" });
            });
            return;
          // the overlay's own geometry is `view`: sent on each size change
          case "view":
            return;
          // the menu bar item's state: ⌃⌥P flips it
          case "tray":
            ov.held = o.held === true;
            send({ t: "agent", held: ov.held });
            hub();
            return;
          case "hide":
          case "show":
            ov.shown = o.t === "show";
            send({ t: "ov-shown", on: ov.shown });
            return;
        }
      },
      on(fn) {
        ov.fns.push(fn);
      },
      close() {
        ov.html = "";
        ov.fns = [];
        send({ t: "ov-html", html: "" });
        send({ t: "agent", off: true });
        hub();
      },
    };
    return adapter;
  };

  // --- the server --------------------------------------------------------------
  let port = 0;
  const allowed = (req: IncomingMessage): boolean => {
    // DNS rebinding: only our own address names us
    if (req.headers.host !== `127.0.0.1:${port}`) return false;
    const k = new URL(req.url ?? "/", `http://127.0.0.1:${port}`).searchParams.get("k") ?? "";
    return sameSecret(k, token);
  };
  const viewerHtml = livePage("viewer.html").replace(
    '<html lang="en" data-theme="dark">',
    `<html lang="en" data-theme="${opts.theme ?? "dark"}">`,
  );
  const server: Server = createServer((req, res) => {
    if (!allowed(req)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    res.setHeader("cache-control", "no-store");
    res.setHeader("referrer-policy", "no-referrer");
    const path = new URL(req.url ?? "/", `http://127.0.0.1:${port}`).pathname;
    if (path.startsWith("/x/")) {
      const a = termAsset(path, opts.readOnly);
      res.statusCode = a ? 200 : 404;
      if (a) res.setHeader("content-type", a.type);
      res.end(a?.body);
      return;
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader(
      "content-security-policy",
      `default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self' ws://127.0.0.1:${port}; frame-src about:`,
    );
    res.end(viewerHtml);
  });
  let idleT: NodeJS.Timeout | undefined;
  const idleSoon = () => {
    const idle = opts.onIdle;
    if (!idle) return;
    clearTimeout(idleT);
    idleT = setTimeout(() => {
      if (!views.size && !closed) idle.fn();
    }, idle.ms);
    idleT.unref();
  };
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4_000_000 });
  const termWss = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });
  server.on("upgrade", (req, socket, head) => {
    // a page in the person's own browser cannot connect: its Origin is not ours
    if (!allowed(req) || req.headers.origin !== `http://127.0.0.1:${port}`) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    // a panel's pty: a shell on the task's tmux; never a watched run's, never counted as a viewer
    if (new URL(req.url ?? "/", `http://127.0.0.1:${port}`).pathname === "/term") {
      if (opts.readOnly || closed) {
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        return;
      }
      termWss.handleUpgrade(req, socket, head, (ws) => terms.accept(ws));
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const v: View = { ws, own: false, tab: null, tile: null, on: true };
      views.set(ws, v);
      terms.watchers(views.size);
      clearTimeout(idleT);
      ws.on("message", (d, binary) => {
        if (binary) return;
        try {
          onViewer(JSON.parse(String(d)) as ViewerMsg, ws);
        } catch {
          // not a message of ours
        }
      });
      ws.on("close", () => {
        views.delete(ws);
        terms.watchers(views.size);
        syncViewed();
        void stream();
        if (!views.size) idleSoon();
      });
      ws.send(
        JSON.stringify({
          t: "hello",
          site: opts.site,
          scale: opts.scale,
          view,
          fixed: !!opts.fixed,
          needs,
          window: !!opts.onWindow && !opts.readOnly,
          readOnly: !!opts.readOnly,
          signing: signingAs,
          ...terms.hello(),
        }),
      );
      if (ov.html) {
        ov.loaded = false;
        ws.send(JSON.stringify({ t: "ov-html", html: ov.html }));
        ws.send(JSON.stringify({ t: "ov-shown", on: ov.shown }));
        ws.send(JSON.stringify({ t: "agent", held: ov.held }));
      }
      tabList();
      void stream();
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  server.unref();
  port = (server.address() as AddressInfo).port;

  const onPage = (p: Page) => void adding.set(p, add(p));
  context.on("page", onPage);
  for (const p of context.pages()) await add(p);
  void app();
  idleSoon();

  /** The tray's pause, flipped or set; the agent's loop reads it from the overlay. */
  function hold(held = !ov.held) {
    if (held === ov.held) return;
    for (const fn of ov.fns) fn({ t: "js", pause: held });
  }
  const live: LiveView = {
    port,
    token,
    get moved() {
      return moved;
    },
    get movedUrls() {
      return movedUrls;
    },
    profileDir: opts.profileDir,
    onBack(fn) {
      backFn = fn;
    },
    person(why) {
      needs = why ?? "";
      send({ t: "needs", why: needs });
      hub();
      if (!why) {
        host?.send({ t: "calm" });
        return;
      }
      // a viewer the person quit comes back for the next ask; a new one shows the toast itself
      if (host && !hostDead) host.send({ t: "attention", why });
      else if (notifyOn()) void app();
    },
    overlayHost: () => overlayHost(),
    pause: (held) => hold(held),
    terminal(t) {
      if (!opts.readOnly && !closed) terms.set(t);
    },
    flow(f) {
      flowNow = f;
      hub();
    },
    signInBy(fn) {
      signer = fn;
    },
    async geometry(page) {
      followed = page;
      tabList();
      return {
        pid: host?.pid ?? 0,
        windowId: 0,
        bounds: { x: 0, y: 0, w: view.w, h: view.h },
        view: { outerW: view.w, outerH: view.h, innerW: view.w, innerH: view.h, dpr: opts.dpr },
      };
    },
    async close() {
      if (closed) {
        if (!rowKept) return;
        rowKept = false;
        backFn = null;
        host?.close();
        link?.close();
        return;
      }
      closed = true;
      context.off("page", onPage);
      for (const t of tabs) {
        t.unwatch();
        for (const off of t.offs.splice(0)) off();
        if (t.offRepaint) clearTimeout(t.offRepaint);
      }
      clearTimeout(idleT);
      askDialogsWith(context, null);
      for (const [, done] of dialogs) done(null);
      for (const v of views.values()) v.ws.close();
      terms.close();
      wss.close();
      termWss.close();
      server.close();
      // moved with Bring back: the row ("In Chrome") stays until the next close
      if (!rowKept) {
        host?.close();
        link?.close();
      }
      if (byContext.get(context) === live) byContext.delete(context);
    },
  };
  // a watched run is no session's view: explore never finds it
  if (!opts.readOnly) byContext.set(context, live);
  return live;
}

/** A watched run with no viewer goes back to lazy after this long. */
const RUN_IDLE_MS = 30_000;

export interface RunWatch {
  close(): Promise<void>;
}

/**
 * The scale headless really paints at: device px over CSS px. devicePixelRatio says the emulated
 * DPR; without --force-device-scale-factor frames come at 1x (measured 11-28).
 */
async function paintScale(page: Page, fallback: number): Promise<number> {
  // shared, never detached: a page session's detach turns off its passkeys (page-cdp.ts)
  const s = await within(
    pageCdp(page).catch(() => null),
    BUSY_MS,
  );
  if (!s) return fallback;
  try {
    // a busy page answers when it frees: the launch's scale meanwhile
    const m = await within(s.send("Page.getLayoutMetrics"), BUSY_MS);
    const css = m?.cssVisualViewport.clientWidth ?? 0;
    return m && css > 0 ? m.visualViewport.clientWidth / css : fallback;
  } catch {
    return fallback;
  }
}

/**
 * A headless run's lazy hub row (designs/2026-11-25-live-view.md §Hub, "Headless runs"). Nothing
 * runs in the page until a person opens the row; then a read-only live view at the run's own
 * viewport. null: no hub here.
 */
export function watchRun(
  context: BrowserContext,
  view: Omit<LiveViewOptions, "host" | "hub" | "readOnly" | "onIdle" | "onWindow">,
  row: { id: string; kind: HubKind; idleMs?: number },
  hubOpts: HubOptions = {},
): RunWatch | null {
  const log = view.log ?? ((l: string) => console.error(`autobrowse live: ${l}`));
  const job = hubJobOf();
  const topic = hubTopicOf();
  const link = joinHub(
    {
      id: row.id,
      site: view.site,
      kind: row.kind,
      ...(view.profileDir ? { profile: basename(view.profileDir) } : {}),
      lazy: true,
      pausable: false,
      ...(job ? { job } : {}),
      ...(topic ? { topic } : {}),
    },
    { log, ...hubOpts },
  );
  if (!link) return null;
  let lv: LiveView | null = null;
  let opening: Promise<void> | null = null;
  let closed = false;
  /**
   * The hub asked and no view is up yet. The ask holds: an open that brings no view tries again
   * on the run's own next page event (a page opens or loads), never on a timer, and never with a
   * call into the page. The view's `url` is the run's answer to the hub.
   */
  let wanted = false;
  let armed = false;
  const retry = () => void tryOpen();
  const arm = (on: boolean) => {
    if (armed === on) return;
    armed = on;
    if (on) {
      context.on("page", retry);
      for (const p of context.pages()) p.on("load", retry);
    } else {
      context.off("page", retry);
      for (const p of context.pages()) p.off("load", retry);
    }
  };
  const stop = async () => {
    wanted = false;
    arm(false);
    const v = lv;
    lv = null;
    await v?.close();
  };
  const open = async () => {
    // the run closed its first page: the one it still has
    const main = view.main.isClosed() ? context.pages()[0] : view.main;
    if (!main) return log(`${view.site}: a run with no page cannot be watched`);
    const vp = main.viewportSize();
    const fixed = view.fixed ?? (vp ? { w: vp.width, h: vp.height } : null);
    // the run's size is the run's: a view with no fixed size would resize it
    if (!fixed) {
      // a window of its own (--window): Watch raises it; the person's ask, so taking the front is fine
      wanted = false;
      await main.bringToFront().catch(() => undefined);
      return log(`${view.site}: a run in its own window: raised it, no live view`);
    }
    const v = await startLiveView(context, {
      ...view,
      main,
      dpr: await paintScale(main, view.dpr),
      fixed,
      readOnly: true,
      hub: { id: row.id, kind: row.kind, pausable: false },
      host: async () => link.host(),
      onIdle: { ms: row.idleMs ?? RUN_IDLE_MS, fn: () => void stop() },
      log,
    });
    if (closed) await v.close();
    else lv = v;
  };
  function tryOpen() {
    if (!wanted || lv || opening || closed) return;
    opening = open()
      .catch((err: Error) => log(`${view.site}: ${err.message}`))
      .finally(() => {
        opening = null;
        // no view: wait for the run's next page event
        arm(wanted && !lv && !closed);
      });
  }
  link.on((e) => {
    // the hub's speed: the run's hands read it, watched or not (WA-1503)
    if (e.t === "pace") setPace(context, typeof e.k === "number" ? e.k : null);
    else if (e.t === "watch") {
      wanted = true;
      tryOpen();
    }
    // the hub went away: its pane with it
    else if (e.t === "exit") void stop();
  });
  return {
    async close() {
      closed = true;
      arm(false);
      // an open in flight never holds the run's close; it closes its own view when it lands
      await within(opening ?? Promise.resolve(), BUSY_MS * 2);
      await stop();
      link.close();
    },
  };
}
