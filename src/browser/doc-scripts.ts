/**
 * Scripts in every document, their channel back to Node, and traces (WA-1525,
 * decisions/2026-12-02-no-patchright-document-hooks.md). Patchright serves every document
 * through `Fetch.fulfillRequest` once a context holds one of its init scripts, bindings or a
 * trace; Chrome then refuses WebAuthn ("TLS certificate errors"). So on Chrome: raw CDP per
 * page and per out-of-process frame, our own isolated world, a binding per execution context
 * (bindings report without `Runtime.enable`, a bot tell). Firefox and WebKit run plain
 * Playwright, which rewrites nothing: its own API there.
 */
import { randomBytes } from "node:crypto";
import type { BrowserContext, CDPSession, Frame, Page } from "playwright";
import { pageCdp } from "./page-cdp.js";

export interface DocScript {
  /** JS body run at each document start in a world of its own; `report(value)` sends `value` to `onReport`. */
  isolated: string;
  /** JS body run in the page's own world (its errors fire only there); its `report` goes through the isolated part. */
  main?: string;
  onReport?: (value: unknown, page: Page) => void;
}

interface Built {
  world: string;
  binding: string;
  flush: string;
  main?: string;
  isolated: string;
}

function build(s: DocScript): Built {
  const id = randomBytes(6).toString("hex");
  const binding = `b${id}`;
  const flush = `f${id}`;
  const event = `e${id}`;
  // isolated world: its globals are its own, so the run-once flag and queue are invisible to the page
  const isolated = `(() => {
  if (globalThis.g${id}) return; globalThis.g${id} = 1;
  const q = [];
  const report = (v) => { const s = JSON.stringify(v); const f = globalThis.${binding}; if (typeof f === "function") f(s); else q.push(s); };
  globalThis.${flush} = () => { const f = globalThis.${binding}; while (q.length && typeof f === "function") f(q.shift()); };
  ${s.main ? `addEventListener(${JSON.stringify(event)}, (e) => { try { report(JSON.parse(e.detail)); } catch {} }, true);` : ""}
  ((report) => { ${s.isolated}
  })(report);
})();`;
  // main world: refs taken at document start, before page code can wrap them; no global left behind
  const main =
    s.main &&
    `(() => {
  const send = EventTarget.prototype.dispatchEvent, Ev = CustomEvent, w = window;
  const report = (v) => { try { send.call(w, new Ev(${JSON.stringify(event)}, { detail: JSON.stringify(v) })); } catch {} };
  ((report) => { ${s.main}
  })(report);
})();`;
  return { world: `w${id}`, binding, flush, isolated, ...(main ? { main } : {}) };
}

/** Plain Playwright (Firefox, WebKit): both parts in the page's world, the binding by Playwright. */
function playwrightSources(s: DocScript, b: Built): string {
  const report = `(v) => { try { window.${b.binding}(JSON.stringify(v)); } catch {} }`;
  const part = (body: string) => `((report) => { ${body}\n})(${report});`;
  return [s.main, s.isolated]
    .filter((x): x is string => !!x)
    .map(part)
    .join("\n");
}

type FrameTree = { frame: { id: string }; childFrames?: FrameTree[] };
const frameIds = (t: FrameTree): string[] => [
  t.frame.id,
  ...(t.childFrames ?? []).flatMap(frameIds),
];

/** One CDP target (a page, or an out-of-process frame): both scripts, then a binding per document. */
async function hookTarget(cdp: CDPSession, page: Page, s: DocScript, b: Built): Promise<void> {
  await cdp.send("Page.enable");
  // Chrome runs a world's script once the page's own context exists; a page with no script
  // of its own never makes one (patchright keeps Runtime off), so a main-world part always goes first
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: b.main ?? ";",
    runImmediately: true,
  });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: b.isolated,
    worldName: b.world,
    runImmediately: true,
  });
  const onReport = s.onReport;
  if (!onReport) return;
  cdp.on("Runtime.bindingCalled", (e) => {
    if (e.name !== b.binding) return;
    let v: unknown;
    try {
      v = JSON.parse(e.payload);
    } catch {
      return;
    }
    onReport(v, page);
  });
  // a document's world is ours by name: createIsolatedWorld returns the one the script ran in
  const attach = async (frameId: string) => {
    const { executionContextId } = await cdp.send("Page.createIsolatedWorld", {
      frameId,
      worldName: b.world,
      grantUniveralAccess: true,
    });
    await cdp.send("Runtime.addBinding", { name: b.binding, executionContextId });
    // reports sent before the binding existed
    await cdp.send("Runtime.evaluate", {
      expression: `globalThis.${b.flush}?.()`,
      contextId: executionContextId,
    });
  };
  // at commit the new document's world may not exist yet: bind again once it surely does
  cdp.on("Page.frameNavigated", (e) => void attach(e.frame.id).catch(() => undefined));
  cdp.on("Page.lifecycleEvent", (e) => {
    if (e.name === "DOMContentLoaded" || e.name === "load")
      void attach(e.frameId).catch(() => undefined);
  });
  await cdp.send("Page.setLifecycleEventsEnabled", { enabled: true });
  const { frameTree } = (await cdp.send("Page.getFrameTree")) as { frameTree: FrameTree };
  await Promise.all(frameIds(frameTree).map((id) => attach(id).catch(() => undefined)));
}

async function hookPage(page: Page, s: DocScript, b: Built, cdp: CDPSession): Promise<void> {
  await hookTarget(cdp, page, s, b);
  // out-of-process frames are targets of their own; newCDPSession refuses an in-process one
  const seen = new Set<string>();
  const oopif = async (frame: Frame) => {
    if (frame === page.mainFrame()) return;
    const f = await page
      .context()
      .newCDPSession(frame)
      .catch(() => null);
    if (!f) return;
    const { targetInfo } = await f.send("Target.getTargetInfo");
    // biome-ignore lint/plugin: an out-of-process frame session, not a page session
    if (seen.has(targetInfo.targetId)) return void f.detach().catch(() => undefined);
    seen.add(targetInfo.targetId);
    await hookTarget(f, page, s, b);
  };
  page.on("framenavigated", (frame) => void oopif(frame).catch(() => undefined));
  await Promise.all(page.frames().map((f) => oopif(f).catch(() => undefined)));
}

const NOT_CHROMIUM = /only available in Chromium|not supported/i;

/**
 * Run `s` in every document of `target` (a page, or a context: its pages now and later), from
 * the document's start; the document open now runs it at once. `onReport` gets each value a
 * script reports. Never Playwright's `addInitScript` or `exposeBinding` on Chrome.
 */
export async function runInEveryDocument(
  target: Page | BrowserContext,
  s: DocScript,
): Promise<void> {
  const b = build(s);
  const isPage = "mainFrame" in target;
  const context = isPage ? target.context() : target;
  const pages = isPage ? [target] : context.pages();
  let chromium: boolean | undefined;

  const playwright = async () => {
    const src = playwrightSources(s, b);
    const onReport = s.onReport;
    if (onReport)
      await target.exposeBinding(b.binding, (from, json: string) => {
        try {
          onReport(JSON.parse(json), from.page);
        } catch {}
      });
    await target.addInitScript(src);
    // the open document predates the init script
    await Promise.all(pages.map((p) => p.evaluate(src).catch(() => undefined)));
  };

  const one = async (page: Page) => {
    const cdp = await context.newCDPSession(page).catch((err: unknown) => err as Error);
    if (cdp instanceof Error) {
      if (chromium === undefined && NOT_CHROMIUM.test(cdp.message)) {
        chromium = false;
        await playwright();
      }
      return;
    }
    chromium = true;
    await hookPage(page, s, b, cdp);
  };

  const first = pages[0];
  if (first) await one(first);
  if (chromium === false) return;
  await Promise.all(pages.slice(1).map((p) => one(p).catch(() => undefined)));
  if (!isPage)
    context.on("page", (p) => {
      if (chromium !== false) void one(p).catch(() => undefined);
    });
}

/**
 * Start a Playwright trace where it is safe: never on Chrome, where patchright's trace rewrites
 * every document and breaks WebAuthn. False when no trace runs.
 */
export async function startTrace(
  context: BrowserContext,
  o: { screenshots: boolean; snapshots: boolean },
): Promise<boolean> {
  const page = context.pages()[0];
  if (!page) return false;
  // shared session: a detach here would turn off the page's passkeys (page-cdp.ts)
  if (
    await pageCdp(page).then(
      () => true,
      () => false,
    )
  )
    return false;
  return context.tracing
    .start(o)
    .then(() => true)
    .catch(() => false);
}
