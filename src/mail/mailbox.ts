/**
 * The mail module's core, with its parts handed in: an address → its sources → a raced read →
 * the matcher → a code, a link or the mail. `index.ts` wires the parts from settings.
 */
import type { CodeSource, Message, TypedCodes } from "../auth/codes.js";
import {
  type CodeAsk,
  type LinkAsk,
  PREFER_WAIT_MS,
  pickCode,
  pickLink,
  SKEW_MS,
  unmatchedCodeMails,
  unmatchedVerifyMails,
  wordsOf,
} from "./match.js";
import { type RaceOptions, raceSources, type SourceResult } from "./race.js";
import { noMail, sourceOf } from "./registry.js";
import type { MailSource, MailSpec, SourceContext } from "./source.js";

export interface CodeQuery extends Omit<CodeAsk, "skewMs" | "anyText" | "preferOnly"> {
  /** Give up after this; default 90 s. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface LinkQuery extends Omit<LinkAsk, "skewMs"> {
  /** Give up after this; default 180 s. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** A mail and the source that read it. */
export type MailRow = Message & { source: string };

/** No code or link came: each source's result and the mails seen but not taken. */
export class MailMiss extends Error {
  readonly results: readonly SourceResult[];
  readonly unmatched: readonly string[];
  readonly aborted: boolean;
  constructor(
    message: string,
    results: readonly SourceResult[],
    unmatched: readonly string[],
    aborted: boolean,
  ) {
    super(message);
    this.name = "MailMiss";
    this.results = results;
    this.unmatched = unmatched;
    this.aborted = aborted;
  }
}

export interface MailboxDeps {
  /** The address's `mail` list (or its default); sync, so a sign-in can ask `offers`. */
  specs(address: string): readonly MailSpec[];
  /** What its sources read with. */
  context(address: string): SourceContext;
  /** Codes and links used already, by every process on the machine. */
  spent: TypedCodes;
  now?: RaceOptions["now"];
  sleep?: RaceOptions["sleep"];
}

export interface Mailbox {
  specs(address: string): MailSpec[];
  sources(address: string): MailSource[];
  /** The code mailed to `address`, never one used before; throws `MailMiss` after the timeout. */
  code(address: string, q: CodeQuery): Promise<string>;
  /** The verify link mailed to `address`, never one used before; throws `MailMiss` after the timeout. */
  link(address: string, q: LinkQuery): Promise<string>;
  /** Every source read once: the mail after `since`, newest first, and each source's result. */
  mail(address: string, q: { since: Date }): Promise<{ mails: MailRow[]; sources: SourceResult[] }>;
}

/** Links share the spent file under their own key. */
const linkKey = (address: string) => `link:${address}`;
const norm = (a: string) => a.trim().toLowerCase();

function missText(
  what: string,
  address: string,
  since: Date,
  timeoutMs: number,
  match: string[],
  results: readonly SourceResult[],
  unmatched: readonly string[],
): string {
  const lines = [
    `no ${what} for ${address} after ${since.toISOString()} in ${Math.round(timeoutMs / 1000)} s${match.length ? ` (match: ${match.join(", ")})` : ""}`,
    ...results.map(
      (r) =>
        `  ${r.id}: ${r.error ? `error: ${r.error}` : r.mails === undefined ? "no read finished" : `${r.mails} mail(s)`}`,
    ),
  ];
  if (unmatched.length)
    lines.push(`  ${what} mails seen, not taken:`, ...unmatched.slice(0, 8).map((u) => `    ${u}`));
  return lines.join("\n");
}

export function mailbox(deps: MailboxDeps): Mailbox {
  const specs = (address: string) => [...deps.specs(norm(address))];
  const sources = (address: string) => {
    const a = norm(address);
    const ctx = deps.context(a);
    return specs(a).map((s) => sourceOf(s, ctx));
  };
  const raceOf = (q: { timeoutMs: number; signal?: AbortSignal | undefined }): RaceOptions => ({
    timeoutMs: q.timeoutMs,
    ...(q.signal ? { signal: q.signal } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  });
  const from = (since: Date) => new Date(since.getTime() - SKEW_MS);
  const known = (address: string): MailSource[] => {
    const got = sources(address);
    if (!got.length) throw new Error(noMail(address));
    return got;
  };
  return {
    specs,
    sources,
    async code(address, q) {
      const a = norm(address);
      const list = known(a);
      const timeoutMs = q.timeoutMs ?? 90_000;
      // spent codes by the address: one code, whichever source showed it
      const spent = (c: string) => deps.spent.has(a, c);
      const now = deps.now ?? Date.now;
      const anyFrom = now() + Math.min(PREFER_WAIT_MS, timeoutMs / 2);
      const { hit, results, seen } = await raceSources(
        list,
        from(q.since),
        (mails) => {
          const got = pickCode(mails, { ...q, preferOnly: now() < anyFrom }, spent);
          if (got) deps.spent.add(a, got.code);
          return got?.code ?? null;
        },
        raceOf({ timeoutMs, signal: q.signal }),
      );
      if (hit !== null) return hit;
      const unmatched = unmatchedCodeMails(seen, q, spent);
      throw new MailMiss(
        missText("code", a, q.since, timeoutMs, wordsOf(q.match), results, unmatched),
        results,
        unmatched,
        Boolean(q.signal?.aborted),
      );
    },
    async link(address, q) {
      const a = norm(address);
      const list = known(a);
      const timeoutMs = q.timeoutMs ?? 180_000;
      const spent = (href: string) => deps.spent.has(linkKey(a), href);
      const { hit, results, seen } = await raceSources(
        list,
        from(q.since),
        (mails) => {
          const got = pickLink(mails, q, spent);
          if (got) deps.spent.add(linkKey(a), got.link);
          return got?.link ?? null;
        },
        raceOf({ timeoutMs, signal: q.signal }),
      );
      if (hit !== null) return hit;
      const unmatched = unmatchedVerifyMails(seen, q);
      throw new MailMiss(
        missText("link", a, q.since, timeoutMs, wordsOf(q.match), results, unmatched),
        results,
        unmatched,
        Boolean(q.signal?.aborted),
      );
    },
    async mail(address, q) {
      const list = known(address);
      const got = await Promise.allSettled(list.map((s) => s.read({ since: q.since })));
      const mails: MailRow[] = [];
      const results = got.map((g, i): SourceResult => {
        const id = (list[i] as MailSource).id;
        if (g.status === "rejected")
          return { id, error: String(g.reason instanceof Error ? g.reason.message : g.reason) };
        for (const m of g.value) if (m.at >= q.since) mails.push({ ...m, source: id });
        return { id, mails: g.value.length };
      });
      if (results.every((r) => r.error))
        throw new Error(results.map((r) => `${r.id}: ${r.error}`).join("; "));
      return { mails: mails.sort((x, y) => y.at.getTime() - x.at.getTime()), sources: results };
    },
  };
}

/** The mailbox as a sign-in's code source: `email` only; a miss is null (the login says "no code"). */
export function mailCodeSource(box: Mailbox, o: { inbox?: string } = {}): CodeSource {
  const addressOf = (cred: { username: string; codesInbox?: string | undefined }) =>
    cred.codesInbox ?? o.inbox ?? (cred.username.includes("@") ? cred.username : null);
  const reads = (address: string | null) => {
    if (!address) return false;
    try {
      return box.specs(address).length > 0;
    } catch {
      return false;
    }
  };
  return {
    offers: (kind, cred) => kind === "email" && reads(addressOf(cred)),
    inbox: (kind, cred) => (kind === "email" ? addressOf(cred) : null),
    async get(req, cred) {
      const address = addressOf(cred);
      if (req.kind !== "email" || !address || !reads(address)) return null;
      try {
        return await box.code(address, {
          since: req.since,
          ...(req.hint ? { match: req.hint } : {}),
          ...(req.prefer ? { prefer: req.prefer } : {}),
          ...(req.signal ? { signal: req.signal } : {}),
        });
      } catch (err) {
        if (!(err instanceof MailMiss)) throw err;
        if (!err.aborted) console.warn(err.message);
        return null;
      }
    },
  };
}
