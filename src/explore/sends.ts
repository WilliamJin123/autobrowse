/**
 * What left the browser during a one-time act (`once`). A click that raised no error is no proof of
 * a send: 12-17, SmartRecruiters swallowed the click, UKG bounced it to sign-in, both read as sent.
 */
import type { BrowserContext, Page, Request } from "playwright";

export interface Sent {
  method: string;
  url: string;
  /** Null while the answer is still out. */
  status: number | null;
  location?: string;
  /** The answer's JSON says `success: false`. */
  refused?: boolean;
}

/** Beacons and bot checks: never the send itself. An unknown host counts as a send. */
const BEACON =
  /\/cdn-cgi\/|datadome\.co|trackjs\.com|onetrust\.com|cookielaw\.org|google-analytics\.com|googletagmanager\.com|doubleclick\.net|sentry\.io|nr-data\.net|linkedin\.com\/(li\/track|talentwidgets)|\/\/rum\.|clarity\.ms|hotjar\.(com|io)/i;
const SIGN_IN = /\/(account\/)?(login|signin|sign-in|authorize)\b/i;

export const isSend = (method: string, url: string, type = ""): boolean =>
  !/^(GET|HEAD|OPTIONS)$/i.test(method) && type !== "ping" && !BEACON.test(url);

export type SendRead = { verdict: "sent" } | { verdict: "not_sent"; reason: string };

/** Address and all text a reader hears, shadow parts too; null when unreadable. */
export const pageRead = (page: Page): Promise<string | null> =>
  page
    .locator("body")
    .ariaSnapshot({ timeout: 5_000 })
    .then((t) => `${page.url()}\n${t.replace(/ \[active\]/g, "")}`)
    .catch(() => null);

/** `moved`: the page went elsewhere or reads differently. Doubt reads as sent: never a double send. */
export function readSends(sends: readonly Sent[], moved: boolean): SendRead {
  if (!sends.length)
    return moved
      ? { verdict: "sent" }
      : { verdict: "not_sent", reason: "the click did nothing: no request left, page unchanged" };
  const bounced = (s: Sent) =>
    s.status !== null && s.status >= 300 && s.status < 400 && SIGN_IN.test(s.location ?? "");
  if (sends.every((s) => bounced(s) || s.refused))
    return {
      verdict: "not_sent",
      reason: sends.some(bounced)
        ? "the site sent it to sign-in: the session timed out. Sign in, fill again, submit"
        : "the site refused it (success: false): read the page's error, fix it, submit",
    };
  return { verdict: "sent" };
}

/** Listens until `end`; `settle` waits for a first send, then for its answer. */
export function watchSends(context: BrowserContext): {
  settle(o?: { firstMs?: number; answerMs?: number }): Promise<Sent[]>;
  end(): void;
} {
  const sends: Sent[] = [];
  const open = new Set<Promise<void>>();
  const on = (r: Request) => {
    if (!isSend(r.method(), r.url(), r.resourceType())) return;
    const s: Sent = { method: r.method(), url: r.url(), status: null };
    sends.push(s);
    const read = (async () => {
      const res = await r.response();
      if (!res) return;
      const h = res.headers();
      if (h.location) s.location = h.location;
      if (/json/i.test(h["content-type"] ?? "") && Number(h["content-length"] ?? 0) < 65_536) {
        const body = (await res.json().catch(() => null)) as { success?: unknown } | null;
        if (body?.success === false) s.refused = true;
      }
      s.status = res.status();
    })().catch(() => undefined);
    open.add(read);
    void read.finally(() => open.delete(read));
  };
  context.on("request", on);
  const until = async (ms: number, ok: () => boolean) => {
    for (const end = Date.now() + ms; !ok() && Date.now() < end; )
      await new Promise((r) => setTimeout(r, 100));
  };
  return {
    async settle({ firstMs = 10_000, answerMs = 10_000 } = {}) {
      await until(firstMs, () => sends.length > 0);
      if (sends.length) await until(answerMs, () => open.size === 0);
      return sends.map((s) => ({ ...s }));
    },
    end: () => void context.off("request", on),
  };
}
