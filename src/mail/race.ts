/**
 * Sources race, not chain (designs/2026-12-04-email-codes.md, v2): each source is read in a loop of
 * its own, at its own pace; each read is matched as it lands; the first match wins. A source that
 * throws is skipped for that read and its error kept for the miss report.
 */
import type { Message } from "../auth/codes.js";
import type { MailSource } from "./source.js";

export interface SourceResult {
  id: string;
  /** Mails its last read gave; absent: no read finished. */
  mails?: number;
  /** Its last read's error, when that read threw. */
  error?: string;
}

export interface RaceOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  now?: () => number;
  /** Resolves early when `signal` aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const nap = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((done) => {
    if (signal.aborted) return done();
    const t = setTimeout(done, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        done();
      },
      { once: true },
    );
  });

const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);

/**
 * Reads every source until `pick` takes a read's mails or the time is up. `pick` runs with no
 * await between the check and its mark (a spent code), so two sources never take one mail.
 */
export async function raceSources<T>(
  sources: readonly MailSource[],
  since: Date,
  pick: (mails: Message[], source: MailSource) => T | null,
  o: RaceOptions,
): Promise<{ hit: T | null; results: SourceResult[]; seen: Message[] }> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? nap;
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  o.signal?.addEventListener("abort", onAbort, { once: true });
  if (o.signal?.aborted) stop.abort();
  const deadline = now() + o.timeoutMs;
  const results = sources.map((s): SourceResult => ({ id: s.id }));
  const seen = new Map<string, Message>();
  let hit: T | null = null;
  const loop = async (s: MailSource, r: SourceResult) => {
    while (!stop.signal.aborted) {
      try {
        const mails = await s.read({ since });
        // a read that lands after the win is dropped: its mail stays for the next ask
        if (stop.signal.aborted) return;
        r.mails = mails.length;
        delete r.error;
        for (const m of mails) seen.set(`${m.from}\n${m.subject}\n${m.at.getTime()}`, m);
        const got = pick(mails, s);
        if (got !== null) {
          hit = got;
          stop.abort();
          return;
        }
      } catch (err) {
        if (stop.signal.aborted) return;
        r.error = why(err);
      }
      const left = deadline - now();
      if (left <= 0) return;
      await sleep(Math.min(s.everyMs, left), stop.signal);
    }
  };
  const all = Promise.all(sources.map((s, i) => loop(s, results[i] as SourceResult)));
  // the deadline ends the race even with a slow read in flight; a real timer: an injected `sleep` is the loops' clock
  await Promise.race([all, nap(Math.max(0, o.timeoutMs), stop.signal)]);
  stop.abort();
  o.signal?.removeEventListener("abort", onAbort);
  return { hit, results, seen: [...seen.values()] };
}
