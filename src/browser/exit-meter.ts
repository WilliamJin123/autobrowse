/**
 * A browser behind a proxy exit pays per byte (designs/2026-12-20-proxy-escalation.md):
 * each page's wire bytes (CDP `Network.loadingFinished.encodedDataLength`) go to the day
 * count, and past the run cap every request is refused. Lean: images, media and fonts are
 * refused, except from captcha hosts (a solver looks at those pictures).
 * Our own CDP `Fetch` client per page, by resource type: a Playwright route would turn the
 * HTTP cache off, and `Network.setBlockedURLs` matches by URL only and lets navigations by.
 */
import type { BrowserContext, CDPSession, Page } from "playwright";

const LEAN_TYPES = ["Image", "Media", "Font"] as const;
/** Captcha vendors: their pictures are the challenge. */
const CAPTCHA_HOSTS =
  /^https?:\/\/([^/]+\.)?(captcha-delivery\.com|datadome\.co|recaptcha\.net|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|geetest\.com|px-cloud\.net|px-cdn\.net)(:\d+)?\//i;
const GOOGLE_CAPTCHA = /^https:\/\/www\.(google|gstatic)\.com\/recaptcha\//i;
const FLUSH_MS = 10_000;

export const captchaAsset = (url: string): boolean =>
  CAPTCHA_HOSTS.test(url) || GOOGLE_CAPTCHA.test(url);

export interface ExitMeter {
  /** The run went past its cap: every request is refused from then on. */
  capped(): boolean;
  /** Wire bytes this run so far. */
  bytes(): number;
  /** Flush the count and let go of the pages. */
  stop(): Promise<void>;
}

interface Paused {
  requestId: string;
  resourceType?: string;
  request: { url: string };
}

export async function meterExit(
  context: BrowserContext,
  o: {
    lean: boolean;
    /** 0 = no cap. */
    runCapBytes: number;
    spent(bytes: number): void;
    onCap(): void;
    /** Once: an open page has no CDP session (Firefox), so nothing here counts, caps or blocks it. */
    onUnmetered?(): void;
    /** Tests: more hosts whose pictures load. */
    keep?: (url: string) => boolean;
  },
): Promise<ExitMeter> {
  const sessions = new Set<CDPSession>();
  let total = 0;
  let flushed = 0;
  let capped = false;
  let unmetered = false;
  const flush = () => {
    const d = total - flushed;
    flushed = total;
    if (d > 0) o.spent(d);
  };
  const patterns = () =>
    capped
      ? [{ urlPattern: "*", requestStage: "Request" as const }]
      : o.lean
        ? LEAN_TYPES.map((resourceType) => ({ resourceType, requestStage: "Request" as const }))
        : null;
  const intercept = async (s: CDPSession) => {
    const p = patterns();
    if (p) await s.send("Fetch.enable", { patterns: p }).catch(() => undefined);
  };
  const add = (n: number) => {
    total += n;
    if (capped || !o.runCapBytes || total < o.runCapBytes) return;
    capped = true;
    for (const s of sessions) void intercept(s);
    flush();
    o.onCap();
  };
  const refused = (e: Paused) =>
    capped ||
    (LEAN_TYPES.includes(e.resourceType as (typeof LEAN_TYPES)[number]) &&
      !captchaAsset(e.request.url) &&
      !o.keep?.(e.request.url));
  const attach = async (page: Page) => {
    const s = await context.newCDPSession(page).catch(() => null);
    if (!s) {
      if (!unmetered && !page.isClosed()) {
        unmetered = true;
        o.onUnmetered?.();
      }
      return;
    }
    sessions.add(s);
    s.on("Network.loadingFinished", (e) => add(e.encodedDataLength));
    // every paused request gets an answer, or it hangs
    s.on("Fetch.requestPaused", (e: Paused) => {
      void (
        refused(e)
          ? s.send("Fetch.failRequest", { requestId: e.requestId, errorReason: "BlockedByClient" })
          : s.send("Fetch.continueRequest", { requestId: e.requestId })
      ).catch(() => undefined);
    });
    await s.send("Network.enable").catch(() => undefined);
    await intercept(s);
  };
  const onPage = (p: Page) => void attach(p);
  context.on("page", onPage);
  await Promise.all(context.pages().map(attach));
  const timer = setInterval(flush, FLUSH_MS);
  timer.unref();
  return {
    capped: () => capped,
    bytes: () => total,
    async stop() {
      clearInterval(timer);
      context.off("page", onPage);
      flush();
      // biome-ignore lint/plugin: our own page sessions, not Playwright's
      await Promise.all([...sessions].map((s) => s.detach().catch(() => undefined)));
      sessions.clear();
    },
  };
}
