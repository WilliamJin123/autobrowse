/**
 * Second factors as code: a TOTP from the stored seed, or a one-time code
 * read out of an inbox we control (email now, SMS through the same shape).
 * A login asks `codes.get(...)` and gets a string or null; it never sees
 * how the code was obtained.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Credential } from "credvault";
import { totp, totpRemainingMs } from "credvault";
import type { InboxRoute } from "./inbox-route.js";

export const CODE_KINDS = ["totp", "email", "sms"] as const;
export type CodeKind = (typeof CODE_KINDS)[number];

export interface CodeRequest {
  site: string;
  kind: CodeKind;
  /** Codes that arrived before this moment are stale (an earlier attempt's). */
  since: Date;
  /** Words the message would contain, any one picks it: "Cloudflare", ["Goldman Sachs", "exvu"]. Matched with case and punctuation dropped. */
  hint?: string | readonly string[];
  /** Stop polling: another source already answered (a code read after this is left for the next ask). */
  signal?: AbortSignal;
  /** Words of the page that asks (its title, its host): a mail whose sender or subject has one goes first. */
  prefer?: readonly string[];
}

export interface CodeSource {
  get(req: CodeRequest, cred: Credential): Promise<string | null>;
  /** Could this source answer for that kind and credential? Lets a sign-in pick its second step before asking. */
  offers(kind: CodeKind, cred: Credential): boolean;
  /** Where the code would land (a number, an address), so a page that lists several can be matched to it. */
  inbox(kind: CodeKind, cred: Credential): string | null;
}

export interface Message {
  from: string;
  subject: string;
  text: string;
  at: Date;
}

/** An inbox this system can read: Gmail through the API, SMS through the paired phone or Twilio. */
export interface MessageReader {
  /** `to`: only mail sent to that address (a forward into a shared inbox); a reader without the filter ignores it. */
  recent(inbox: string, since: Date, o?: { to?: string }): Promise<Message[]>;
}

/** Codes already typed, by inbox: shared so one session never types another's. */
export interface TypedCodes {
  has(inbox: string, code: string): boolean;
  add(inbox: string, code: string): void;
}

/** In this process only. */
export function typedInMemory(): TypedCodes {
  const seen = new Set<string>();
  return {
    has: (inbox, code) => seen.has(`${inbox} ${code}`),
    add: (inbox, code) => void seen.add(`${inbox} ${code}`),
  };
}

/** Every process on the machine: hashes in a file, kept `keepMs` (1 h); a code itself is never written. */
export function typedInFile(
  file: string,
  o: { keepMs?: number; now?: () => number } = {},
): TypedCodes {
  const keepMs = o.keepMs ?? 60 * 60_000;
  const now = o.now ?? Date.now;
  const key = (inbox: string, code: string) =>
    createHash("sha256").update(`${inbox.toLowerCase()} ${code}`).digest("hex").slice(0, 24);
  const read = (): Record<string, number> => {
    try {
      const all = JSON.parse(readFileSync(file, "utf8")) as Record<string, number>;
      const live: Record<string, number> = {};
      for (const [k, at] of Object.entries(all)) if (now() - at < keepMs) live[k] = at;
      return live;
    } catch {
      return {};
    }
  };
  return {
    has: (inbox, code) => key(inbox, code) in read(),
    add(inbox, code) {
      const all = { ...read(), [key(inbox, code)]: now() };
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}

/** Words worth matching in a page's title or host: 3+ letters (BNY), not filler or the hosting product's own. */
const PLAIN_WORDS =
  /^(the|and|for|you|your|our|new|now|all|app|job|net|www|com|org|edu|gov|inc|llc|ltd|corp|careers?|jobs?|apply|login|signin|sign|account|accounts|secure|auth|identity|candidate|oraclecloud|myworkdayjobs|myworkday|workday|greenhouse|icims|lever|ashbyhq|taleo|https?|page|home|portal|verify|verification|code)$/i;
export function pageWords(...texts: string[]): string[] {
  const words = texts
    .join(" ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !PLAIN_WORDS.test(w));
  return [...new Set(words)];
}

/**
 * The code in a message: a prefixed one first (`FB-12345`, `G-123456`), then
 * 4–8 digits next to the word "code" (Facebook's are 5), then any 6–8 digits.
 * A bare 4–5 digit number far from "code" is a year or a zip, not a code.
 * A letters-and-digits one comes only after "code:" or "pin:" (TikTok's), or spaced
 * one character a word after "code" (Threads').
 */
export function extractCode(text: string): string | null {
  const near =
    text.match(/\b[A-Z]{1,4}-(\d{4,8})\b/) ??
    text.match(/code[^0-9]{0,40}?\b(\d{4,8})\b/i) ??
    text.match(/\b(\d{4,8})\b[^0-9]{0,40}?code/i);
  if (near?.[1]) return near[1];
  // one character a word after "code" ("…for Threads 4 B 6 e Y G k f"): joined, a digit in it
  const spaced = text.match(/\bcode\b[^\n]{0,60}?\b((?:[A-Za-z0-9] ){3,7}[A-Za-z0-9])\b/i)?.[1];
  if (spaced && /\d/.test(spaced)) return spaced.replace(/ /g, "");
  const mixed = text.match(/\b(?:code|pin)\b[^:\n]{0,40}:\s*((?=[A-Za-z]*\d)[A-Za-z0-9]{4,8})\b/i);
  if (mixed?.[1]) return mixed[1];
  const any = text.match(/\b(\d{6,8})\b/);
  return any?.[1] ?? null;
}

export interface TotpSourceOptions {
  now?: () => number;
  /** A code with fewer ms left than this waits for the next one, so it is not stale by the time it lands. */
  minRemainingMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export function totpSource(opts: TotpSourceOptions = {}): CodeSource {
  const now = opts.now ?? Date.now;
  const minLeft = opts.minRemainingMs ?? 5_000;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  return {
    offers: (kind, cred) => kind === "totp" && Boolean(cred.totpSecret),
    inbox: () => null,
    async get(req, cred) {
      if (req.kind !== "totp" || !cred.totpSecret) return null;
      const left = totpRemainingMs(now());
      if (left < minLeft) await sleep(left);
      return totp(cred.totpSecret, { at: now() });
    },
  };
}

export interface MessageSourceOptions {
  kind: Exclude<CodeKind, "totp">;
  reader: MessageReader;
  /** Where an address's mail is read (a forward); null: nothing reads it. Default: the address itself. */
  route?: (address: string) => InboxRoute | null;
  /** Codes typed already; default this process only. */
  typed?: TypedCodes;
  /** Which inbox, when the credential does not say. */
  inbox?: string;
  pollMs?: number;
  timeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** A mail that carries a one-time code says so somewhere. */
const CODE_MAIL =
  /\b(code|codes|otp|passcode|pass code|pin|one[- ]time|verification|verify|security|sign[- ]?in|log[- ]?in|confirm)\b|\b[A-Z]{1,4}-\d{4,8}\b/i;

const isPhone = (inbox: string | undefined): boolean =>
  Boolean(inbox && !inbox.includes("@") && /^\+?[\d\s().-]{7,}$/.test(inbox));

/** Lowercase letters and digits only: words and senders compare without case, spaces or dots. */
const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Polls the inbox until a message newer than `since` with a code (and the hint, if any) arrives. */
export function messageSource(opts: MessageSourceOptions): CodeSource {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const pollMs = opts.pollMs ?? 3_000;
  const timeoutMs = opts.timeoutMs ?? 90_000;
  // A phone reads its own number; an address the credential names is for email, not a text.
  const inboxFor = (cred: Credential) =>
    opts.kind === "sms" && opts.inbox && !isPhone(cred.codesInbox)
      ? opts.inbox
      : (cred.codesInbox ?? opts.inbox ?? (cred.username.includes("@") ? cred.username : null));
  // A code typed once is spent: a second sign-in on the same phone never takes it again.
  const typed = opts.typed ?? typedInMemory();
  const routeOf = (address: string): InboxRoute | null =>
    opts.route ? opts.route(address) : { read: address, to: null };
  const routed = (cred: Credential) => {
    const address = inboxFor(cred);
    return address ? routeOf(address) : null;
  };
  return {
    offers: (kind, cred) => kind === opts.kind && routed(cred) !== null,
    inbox: (kind, cred) => (kind === opts.kind ? inboxFor(cred) : null),
    async get(req, cred) {
      if (req.kind !== opts.kind) return null;
      const r = routed(cred);
      if (!r) return null;
      // spent codes by the address they were sent to: one code, whichever inbox showed it
      const inbox = inboxFor(cred) ?? r.read;
      const deadline = now() + timeoutMs;
      // "GM Financial" → "gmfinancial": finds oracle.gmfinancial.com
      const hints = [req.hint ?? []]
        .flat()
        .map(flat)
        .filter((w) => w.length >= 3);
      const prefer = req.prefer ?? [];
      const liked = (m: Message) => {
        const said = `${m.from} ${m.subject}`.toLowerCase();
        return prefer.some((w) => said.includes(w)) ? 1 : 0;
      };
      for (;;) {
        if (req.signal?.aborted) return null;
        const read = (x: InboxRoute) =>
          opts.reader.recent(x.read, req.since, x.to ? { to: x.to } : {});
        // a signed-in mailbox that fails this poll (busy, signed out): its forward answers
        const messages = await read(r).catch((err: unknown) => {
          if (!r.or) throw err;
          return read(r.or);
        });
        if (req.signal?.aborted) return null;
        const match = messages
          .filter((m) => m.at.getTime() >= req.since.getTime())
          .filter(
            (m) =>
              !hints.length ||
              hints.some((w) => flat(`${m.from} ${m.subject} ${m.text}`).includes(w)),
          )
          // an application receipt's req number is no code: the mail must speak of one
          .filter((m) => opts.kind === "sms" || CODE_MAIL.test(`${m.subject}\n${m.text}`))
          // the page's own sender first (two applies share one inbox), then the newest
          .sort((a, b) => liked(b) - liked(a) || b.at.getTime() - a.at.getTime())
          .map((m) => extractCode(`${m.subject}\n${m.text}`))
          .find((c): c is string => c !== null && !typed.has(inbox, c));
        if (match) {
          typed.add(inbox, match);
          return match;
        }
        if (now() >= deadline) return null;
        await sleep(pollMs);
      }
    },
  };
}

/** First source with an answer wins. */
export function codeSources(...sources: CodeSource[]): CodeSource {
  return {
    offers: (kind, cred) => sources.some((s) => s.offers(kind, cred)),
    inbox: (kind, cred) => sources.find((s) => s.offers(kind, cred))?.inbox(kind, cred) ?? null,
    async get(req, cred) {
      for (const s of sources) {
        const c = await s.get(req, cred);
        if (c) return c;
      }
      return null;
    },
  };
}

export const noCodes: CodeSource = {
  get: async () => null,
  offers: () => false,
  inbox: () => null,
};

export interface InboxLockOptions {
  dir?: string;
  /** A holder older than this is gone (a crashed sign-in); its lock is taken over. */
  staleMs?: number;
  /** How long to queue behind another sign-in before giving up. */
  waitMs?: number;
  pollMs?: number;
}

/**
 * One ask at a time per inbox, across every process on this machine. A
 * texted "G-123456" names no account: two sign-ins asking the same phone at
 * once cannot tell their codes apart, so the second waits until the first
 * has asked, read and typed. Resolves to the release.
 */
export async function inboxLock(
  inbox: string,
  o: InboxLockOptions = {},
): Promise<() => Promise<void>> {
  const { mkdir, rm, stat, writeFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const staleMs = o.staleMs ?? 5 * 60_000;
  const waitMs = o.waitMs ?? 10 * 60_000;
  const pollMs = o.pollMs ?? 1_000;
  const root = o.dir ?? join(tmpdir(), "autobrowse-code-locks");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const key = createHash("sha256").update(inbox.toLowerCase()).digest("hex").slice(0, 16);
  const path = join(root, key);
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      await mkdir(path); // atomic: exactly one process gets it
      await writeFile(join(path, "pid"), String(process.pid));
      return () => rm(path, { recursive: true, force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const age = Date.now() - ((await stat(path).catch(() => null))?.mtimeMs ?? 0);
      if (age > staleMs) {
        await rm(path, { recursive: true, force: true });
        continue;
      }
      if (Date.now() >= deadline)
        throw new Error("another sign-in has held this inbox's codes for too long");
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
}
