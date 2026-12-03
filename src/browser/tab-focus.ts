/**
 * One active tab per headless context (designs/2026-11-25-live-view.md, "Tab focus").
 * Playwright pins every tab visible and focused (`Emulation.setFocusEmulationEnabled`, one per
 * page, on its own CDP session); a real window shows one tab. Here a tab keeps that pin only
 * while it is active (the agent acts in it), viewed (a live view or hub tile shows it) or a
 * worker (a read tab: `backgroundPage`). Every other tab is hidden and unfocused, with real events.
 *
 * The agent never acts in a hidden tab: there rAF stops, so click and scrollIntoView time out
 * (measured 11-28). Each input call on a tab makes it active first, through Playwright's own
 * call hook. Private API, pinned to playwright-core 1.63: when it moves, this turns itself off
 * (every tab stays visible, as before) and `test/tab-focus.test.ts` fails.
 */
import type { BrowserContext, Page } from "playwright";
import { pageScript } from "./page-world.js";

/** Playwright protocol calls that send input. Reads, evaluate and screenshot work in a hidden tab. */
const INPUT = new Set([
  "click",
  "dblclick",
  "tap",
  "fill",
  "focus",
  "hover",
  "press",
  "type",
  "check",
  "uncheck",
  "setChecked",
  "selectOption",
  "setInputFiles",
  "dragAndDrop",
  "scrollIntoViewIfNeeded",
  "selectText",
  "keyboardDown",
  "keyboardUp",
  "keyboardPress",
  "keyboardType",
  "keyboardInsertText",
  "mouseMove",
  "mouseDown",
  "mouseUp",
  "mouseClick",
  "mouseWheel",
  "touchscreenTap",
  // they wait on rAF, which a hidden tab never runs
  "waitForFunction",
  "waitForElementState",
]);
/** An element's screenshot waits for it to be stable (rAF); a page's does not. */
const ELEMENT_ONLY = new Set(["screenshot"]);
const VISIBILITY = pageScript("doc.visibility");

/** Playwright's server objects: only the fields used here. */
interface CdpClient {
  send(method: string, params?: object): Promise<unknown>;
}
interface ServerPage {
  delegate?: { _mainFrameSession?: { _client?: CdpClient } };
  isClosed(): boolean;
}
interface ServerContext {
  instrumentation?: {
    addListener(l: object, context: unknown): void;
    removeListener(l: object): void;
  };
}
type ToImpl = (x: unknown) => unknown;

export interface TabFocus {
  /** The tab the agent acts in, or null before its first act. */
  active(): Page | null;
  /** Make this tab the active one: it shows and takes focus; the old one hides. */
  activate(page: Page): Promise<void>;
  /** A person sees this tab (the live view's shown tab, a hub tile): it stays visible. */
  view(page: Page, on: boolean): Promise<void>;
  /** A read tab nobody sees: it stays visible, and its acts never take the front. */
  worker(page: Page): Promise<void>;
  stop(): void;
}

const byContext = new WeakMap<BrowserContext, TabFocus>();

/** The context's tab focus, when `watchTabFocus` runs on it. */
export const tabFocusOf = (context: BrowserContext): TabFocus | undefined => byContext.get(context);

const toImplOf = (context: BrowserContext): ToImpl | null => {
  const t = (context as unknown as { _connection?: { toImpl?: ToImpl } })._connection?.toImpl;
  return typeof t === "function" ? t : null;
};

/**
 * Watch a headless Chromium context. Null where Playwright's internals are missing (a remote
 * browser, another Playwright): every tab then stays visible. Never on a headed window: the
 * person's tab strip decides there, and `Page.bringToFront` would raise the window.
 */
export function watchTabFocus(context: BrowserContext, first?: Page): TabFocus | null {
  const toImpl = toImplOf(context);
  const server = toImpl?.(context) as ServerContext | undefined;
  const hook = server?.instrumentation;
  if (!toImpl || !hook) return null;
  const pageOf = (p: Page) => toImpl(p) as ServerPage;
  const client = (sp: ServerPage) => sp.delegate?._mainFrameSession?._client;
  if (first && !client(pageOf(first))) return null;

  const byServer = new WeakMap<ServerPage, Page>();
  const viewed = new WeakSet<Page>();
  const workers = new WeakSet<Page>();
  /** The pin each tab has now; unknown = Playwright's own (on). */
  const pinned = new WeakMap<Page, boolean>();
  /** One chain per tab: sends go out in call order. */
  const chain = new WeakMap<Page, Promise<unknown>>();
  let current: Page | null = null;
  let stopped = false;

  const queue = (p: Page, fn: () => Promise<unknown>) => {
    const next = (chain.get(p) ?? Promise.resolve()).then(fn).catch(() => undefined);
    chain.set(p, next);
    return next;
  };
  const sync = (p: Page) =>
    queue(p, async () => {
      if (p.isClosed()) return;
      const want = stopped || p === current || viewed.has(p) || workers.has(p);
      if (pinned.get(p) === want) return;
      pinned.set(p, want);
      await client(pageOf(p))?.send("Emulation.setFocusEmulationEnabled", { enabled: want });
    });

  /** Chrome's own answer, past our pin: a tab opened in front (a popup, `newPage`) is the front tab. */
  const inFront = async (p: Page) => {
    // biome-ignore lint/plugin: the expression is pageScript("doc.visibility"), from src/page
    const got = client(pageOf(p))?.send("Runtime.evaluate", {
      expression: VISIBILITY,
      returnByValue: true,
    }) as Promise<{ result?: { value?: unknown } }> | undefined;
    const r = await Promise.race([got, new Promise<null>((ok) => setTimeout(ok, 1000, null))]);
    return r?.result?.value === "visible";
  };

  /** The active tab closed: Chrome shows a neighbour, which becomes active, as in a real window. */
  const adoptFront = async () => {
    for (const q of context.pages()) {
      if (current || stopped) return;
      if (q.isClosed() || workers.has(q) || viewed.has(q)) continue;
      if (!(await inFront(q).catch(() => false)) || current) continue;
      current = q;
      await sync(q);
      return;
    }
  };
  const onClose = (p: Page) => () => {
    if (current !== p) return;
    current = null;
    void adoptFront();
  };

  const track = async (p: Page) => {
    byServer.set(pageOf(p), p);
    p.once("close", onClose(p));
    await sync(p);
    if (p === current || workers.has(p)) return;
    if (!(await inFront(p).catch(() => false)) || workers.has(p) || p.isClosed()) return;
    // as in a real window: the new front tab is active, the old one hides
    const prev = current;
    current = p;
    await sync(p);
    if (prev) await sync(prev);
  };

  const activate = async (p: Page) => {
    if (stopped || p.isClosed() || workers.has(p) || current === p) return;
    const prev = current;
    current = p;
    await sync(p);
    // real focus and visibility: the old tab gets blur and visibilitychange
    await queue(p, async () => client(pageOf(p))?.send("Page.bringToFront"));
    if (prev) await sync(prev);
  };

  const listener = {
    async onBeforeCall(progress: { metadata?: { method?: string } }, sdk: unknown) {
      const method = progress?.metadata?.method;
      if (!method) return;
      const sp = (sdk as { attribution?: { page?: ServerPage } })?.attribution?.page;
      if (!INPUT.has(method) && !(ELEMENT_ONLY.has(method) && sdk !== sp)) return;
      const p = sp && byServer.get(sp);
      if (p) await activate(p);
    },
  };
  hook.addListener(listener, server);
  const onPage = (p: Page) => void track(p);
  context.on("page", onPage);
  for (const p of context.pages()) if (p !== first) void track(p);
  if (first) {
    byServer.set(pageOf(first), first);
    first.once("close", onClose(first));
    void activate(first);
  }

  const focus: TabFocus = {
    active: () => current,
    activate,
    async view(p, on) {
      if (on) viewed.add(p);
      else viewed.delete(p);
      await sync(p);
    },
    async worker(p) {
      workers.add(p);
      if (current === p) current = null;
      await sync(p);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      hook.removeListener(listener);
      context.off("page", onPage);
      for (const p of context.pages()) void sync(p); // Playwright's pin back on every tab
      byContext.delete(context);
    },
  };
  byContext.set(context, focus);
  return focus;
}
