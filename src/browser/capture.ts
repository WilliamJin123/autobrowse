/**
 * One capture at a time per page (WA-1550). Chrome's screenshots share the page's surface: one
 * that overlaps a full-page shot comes out blank, leaves the page's layout at the stretched size
 * and, a few rounds on, crashes the renderer (scratchpad zoom/z7). Every capture of a page in
 * this process runs here; watchers (the live view) hold their cast while one runs.
 * Guard: scripts/capture-gate.grit.
 */
import type {
  CDPSession,
  Locator,
  LocatorScreenshotOptions,
  Page,
  PageScreenshotOptions,
} from "playwright";

type Watcher = (on: boolean, by: string) => void;
type Gate = { tail: Promise<unknown>; busy: number; watchers: Set<Watcher> };

const gates = new WeakMap<Page, Gate>();

const gateOf = (page: Page): Gate => {
  let g = gates.get(page);
  if (!g) {
    g = { tail: Promise.resolve(), busy: 0, watchers: new Set() };
    gates.set(page, g);
  }
  return g;
};

/** Run `shoot` once the page's earlier captures end. `by` names the caller to watchers. */
export function capture<T>(page: Page, shoot: () => Promise<T>, by = "run"): Promise<T> {
  const g = gateOf(page);
  g.busy++;
  const turn = g.tail.then(async () => {
    for (const w of g.watchers) w(true, by);
    try {
      return await shoot();
    } finally {
      g.busy--;
      for (const w of g.watchers) w(false, by);
    }
  });
  g.tail = turn.catch(() => undefined);
  return turn;
}

/** A capture runs or waits on this page. */
export const captureBusy = (page: Page): boolean => (gates.get(page)?.busy ?? 0) > 0;

/** Called at each capture's start (`on`) and end; returns the unwatch. */
export function watchCaptures(page: Page, fn: Watcher): () => void {
  const g = gateOf(page);
  g.watchers.add(fn);
  return () => g.watchers.delete(fn);
}

/** Playwright's screenshot of a page or an element, through the gate. */
export function takeShot(target: Page, opts?: PageScreenshotOptions, by?: string): Promise<Buffer>;
export function takeShot(
  target: Locator,
  opts?: LocatorScreenshotOptions,
  by?: string,
): Promise<Buffer>;
export function takeShot(
  target: Page | Locator,
  opts?: PageScreenshotOptions | LocatorScreenshotOptions,
  by = "run",
): Promise<Buffer> {
  if ("mainFrame" in target) {
    // biome-ignore lint/plugin: the gate itself
    return capture(target, () => target.screenshot(opts as PageScreenshotOptions), by);
  }
  // biome-ignore lint/plugin: the gate itself
  return capture(target.page(), () => target.screenshot(opts as LocatorScreenshotOptions), by);
}

/** A raw CDP `Page.captureScreenshot` through the gate: base64, or null on error. */
export function cdpScreenshot(
  page: Page,
  cdp: CDPSession,
  params: {
    format: "jpeg" | "png";
    quality?: number;
    clip?: { x: number; y: number; width: number; height: number; scale: number };
  },
  by = "run",
): Promise<string | null> {
  return capture(
    page,
    () =>
      cdp
        // biome-ignore lint/plugin: the gate itself
        .send("Page.captureScreenshot", params)
        .then((r) => r.data)
        .catch(() => null),
    by,
  );
}
