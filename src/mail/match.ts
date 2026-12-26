/**
 * The matcher (designs/2026-12-04-email-codes.md, v2 "Matcher"): which mail holds the code or the
 * link an ask wants. Pure: mails in, a pick out; the race and the spent file live elsewhere.
 */
import type { Message } from "../auth/codes.js";

/** Mail up to this long before `since` still counts: the page's clock and the mail server's differ. */
export const SKEW_MS = 60_000;

/** A mail that carries a one-time code says so somewhere. */
export const CODE_MAIL =
  /\b(code|codes|otp|passcode|pass code|pin|one[- ]time|verification|verify|security|sign[- ]?in|log[- ]?in|confirm)\b|\b[A-Z]{1,4}-\d{4,8}\b/i;

/** A mail that asks to verify an address or open an account (careers `VERIFY`). */
export const VERIFY_MAIL =
  /verify your (candidate )?(account|email)|confirm your (email|account)|activate your (candidate )?account|email verification|verification (link|code)|verify (your )?email/i;
/** A verify link's text or URL (careers `VERIFY_LINK`). */
export const VERIFY_LINK = /verif|confirm|activat|token|setup/i;
/** A password-reset mail's subject and its link (careers `tools/reset-link.mjs`). */
export const RESET_MAIL = /reset|password|forgot/i;
export const RESET_LINK = /reset|password|token|forgot/i;
/** Links that are never the one asked for. */
const JUNK_LINK = /unsubscribe|privacy|mailto:|support|help/i;

/** Lowercase letters and digits only: "GM Financial" finds `oracle.gmfinancial.com`. */
export const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** `match` as flat words. A short one stays as it is: dropped, `cn` alone let any company's mail in (12-26). */
export function wordsOf(match: string | readonly string[] | undefined): string[] {
  return [match ?? []]
    .flat()
    .map((w) => (isShort(w) ? w.trim().toLowerCase() : flat(w)))
    .filter(Boolean);
}
/** Too short to look for inside other text once flattened (`CN`, `3M`), or not in Latin letters. */
const isShort = (w: string) => flat(w).length < 3;

/**
 * The code in a message: a prefixed one first (`FB-12345`, `G-123456`), then
 * 4–8 digits next to the word "code" (Facebook's are 5), then any 6–8 digits.
 * A bare 4–5 digit number far from "code" is a year or a zip, not a code.
 * A letters-and-digits one comes only after "code:" or "pin:" (TikTok's), spaced
 * one character a word after "code" (Threads'), or between "code" and "This code" (Pega's).
 */
export function extractCode(text: string): string | null {
  // Greenhouse: "…security code field on your application: aBcDeFgH"; 8 of [A-Za-z0-9], a quarter have no digit
  const gh = text.match(/\bcode\b[^\n]{0,80}?\bapplication:\s*([A-Za-z0-9]{8})\b/i)?.[1];
  if (gh) return gh;
  // Shopify's mail: ten digits, a dash in the middle
  const ten = /\bcode\b/i.test(text) && text.match(/(?<![\d-])\d{5}-\d{5}(?![\d-])/)?.[0];
  if (ten) return ten;
  // Pega's mail: "YOUR ACCESS CODE QWRTYF This code expires…"; capitals, often with no digit
  const caps = text.match(/\b[Cc](?:ode|ODE)\s+([A-Z0-9]{4,8})\s+[Tt]his code\b/)?.[1];
  if (caps) return caps;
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

/** HTML as text: styles and heads dropped, link targets kept beside their text. */
export function htmlText(html: string): string {
  return html
    .replace(/<(style|head|script)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi, " $1 ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ");
}

/** Digits a character apart ("1 2 3 4 5 6"): 6–8 of them, joined. */
const SPACED_DIGITS = /(?<!\d ?)(\d(?: \d){5,7})(?! ?\d)/;

/** Rule 6: `extractCode` over subject and text, then the HTML as text, then spaced digits. */
export function codeOf(m: Message): string | null {
  const plain = `${m.subject}\n${m.text}`;
  const html = m.html ? htmlText(m.html) : "";
  return (
    extractCode(plain) ??
    (html ? extractCode(html) : null) ??
    `${plain}\n${html}`.match(SPACED_DIGITS)?.[1]?.replace(/ /g, "") ??
    null
  );
}

/**
 * How long an ask with `prefer` words leaves another sender's code alone: jobs on one inbox run side
 * by side, and the page's own mail can land after a stranger's (Pega's takes about a minute).
 */
export const PREFER_WAIT_MS = 45_000;

export interface CodeAsk {
  since: Date;
  /** Any one picks the mail (sender, subject, text); none given: any code mail. */
  match?: string | readonly string[];
  /** Words of the asking page: a mail whose sender or subject has one goes first. */
  prefer?: readonly string[];
  /** Only mails with a `prefer` word: what an ask takes for its first `PREFER_WAIT_MS`. */
  preferOnly?: boolean;
  /** Before `since` still counted; default `SKEW_MS`. */
  skewMs?: number;
  /** Texts: every message speaks of its code, so no kind filter. */
  anyText?: boolean;
}

const inWindow = (m: Message, since: Date, skewMs: number) =>
  m.at.getTime() >= since.getTime() - skewMs;
const said = (m: Message) =>
  `${m.from} ${m.subject} ${m.text}${m.html ? ` ${htmlText(m.html)}` : ""}`;
const isCodeMail = (m: Message) =>
  CODE_MAIL.test(`${m.subject}\n${m.text}\n${m.html ? htmlText(m.html) : ""}`);

/** Newest first, a `prefer` word in the sender or subject before that; `only`: just those, when words are given. */
function ordered(
  mails: readonly Message[],
  prefer: readonly string[] = [],
  only = false,
): Message[] {
  const liked = prefer.map(flat).filter(Boolean);
  const score = (m: Message) =>
    liked.some((w) => flat(`${m.from} ${m.subject}`).includes(w)) ? 1 : 0;
  return mails
    .filter((m) => !only || !liked.length || score(m) > 0)
    .sort((a, b) => score(b) - score(a) || b.at.getTime() - a.at.getTime());
}

/** A short word counts only standing alone and outside links: "cn" is in many a link's token. */
const standsAlone = (text: string, w: string) => {
  const plain = text.toLowerCase().replace(/https?:\/\/\S+/g, " ");
  if (!flat(w)) return plain.includes(w);
  const at = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${at}(?![\\p{L}\\p{N}])`, "u").test(plain);
};
const hasWord = (m: Message, words: readonly string[]) =>
  !words.length ||
  words.some((w) => (isShort(w) ? standsAlone(said(m), w) : flat(said(m)).includes(w)));

/**
 * Rules 1-6: the window, a code mail, any one word, `prefer` first then newest, never a spent
 * code, extraction falling through. No match-anything fallback when words are given.
 */
export function pickCode(
  mails: readonly Message[],
  ask: CodeAsk,
  spent: (code: string) => boolean,
): { code: string; mail: Message } | null {
  const skew = ask.skewMs ?? SKEW_MS;
  const words = wordsOf(ask.match);
  for (const m of ordered(mails, ask.prefer, ask.preferOnly)) {
    if (!inWindow(m, ask.since, skew)) continue;
    // an application receipt's req number is no code: the mail must speak of one
    if (!ask.anyText && !isCodeMail(m)) continue;
    if (!hasWord(m, words)) continue;
    const code = codeOf(m);
    if (code && !spent(code)) return { code, mail: m };
  }
  return null;
}

/** Rule 7: code mails in the window that the words or the spent file turned away, for the miss. */
export function unmatchedCodeMails(
  mails: readonly Message[],
  ask: CodeAsk,
  spent: (code: string) => boolean,
): string[] {
  const skew = ask.skewMs ?? SKEW_MS;
  const words = wordsOf(ask.match);
  return mails
    .filter((m) => inWindow(m, ask.since, skew) && isCodeMail(m))
    .map((m) => {
      const code = codeOf(m);
      const why = !hasWord(m, words)
        ? "other words"
        : !code
          ? "no code found"
          : spent(code)
            ? "spent"
            : null;
      return why ? `${m.from} "${m.subject}" (${why})` : null;
    })
    .filter((s): s is string => s !== null);
}

export interface Link {
  href: string;
  /** The anchor's text; "" for a bare URL. */
  text: string;
}

/** Links in a mail: anchors (with their text) and bare URLs; Outlook safelinks unwrapped; longest first. */
export function linksOf(m: Message): Link[] {
  const out: Link[] = [];
  const html = m.html ?? "";
  for (const a of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi))
    out.push({
      href: (a[1] ?? "").replace(/&amp;/g, "&"),
      text: (a[2] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    });
  // bare URLs: the text, and HTML text outside tags (Workday's verify mail has no anchor)
  const bare = `${m.text}\n${html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&")}`;
  for (const href of bare.match(/https?:\/\/[^\s<>"')\]]+/g) ?? []) out.push({ href, text: "" });
  return cleanLinks(out);
}

/** Safelinks unwrapped; a cut piece of a longer link dropped; one per href; longest first. */
export function cleanLinks(all: readonly Link[]): Link[] {
  const un = all.map((l) => {
    try {
      const u = new URL(l.href);
      return u.hostname.endsWith("safelinks.protection.outlook.com")
        ? { ...l, href: u.searchParams.get("url") ?? l.href }
        : l;
    } catch {
      return l;
    }
  });
  const byHref = new Map<string, Link>();
  for (const l of un) {
    const had = byHref.get(l.href);
    if (!had || (!had.text && l.text)) byHref.set(l.href, l);
  }
  const kept = [...byHref.values()];
  // a wrapped plain-text link also shows as its cut piece: drop any link a longer one starts with
  return kept
    .filter((l) => !kept.some((o) => o.href.length > l.href.length && o.href.startsWith(l.href)))
    .sort((a, b) => b.href.length - a.href.length);
}

const hostOf = (href: string): string | null => {
  try {
    return new URL(href).hostname.toLowerCase();
  } catch {
    return null;
  }
};
/** `host` or a subdomain of it: `myworkdayjobs.com` takes `dell.wd1.myworkdayjobs.com`. */
const onHost = (href: string, host: string): boolean => {
  const h = hostOf(href);
  const want = host.toLowerCase().replace(/^\.+/, "");
  return h !== null && (h === want || h.endsWith(`.${want}`));
};

export interface LinkAsk {
  since: Date;
  match?: string | readonly string[];
  /** Only a link on this host or its subdomains. */
  host?: string;
  /** A password-reset mail and link, not a verify one. */
  reset?: boolean;
  skewMs?: number;
}

const isVerifyMail = (m: Message, links: readonly Link[]) =>
  VERIFY_MAIL.test(`${m.subject}\n${m.text}`) || links.some((l) => VERIFY_LINK.test(l.text));
const isAsked = (ask: LinkAsk, m: Message, links: readonly Link[]) =>
  ask.reset ? RESET_MAIL.test(m.subject) : isVerifyMail(m, links);

/** The verify link: newest verify mail in the window with a word, its link on `host`, never a spent one. */
export function pickLink(
  mails: readonly Message[],
  ask: LinkAsk,
  spent: (href: string) => boolean,
): { link: string; mail: Message } | null {
  const skew = ask.skewMs ?? SKEW_MS;
  const words = wordsOf(ask.match);
  for (const m of ordered(mails)) {
    if (!inWindow(m, ask.since, skew)) continue;
    const links = linksOf(m).filter((l) => !JUNK_LINK.test(l.href));
    if (!isAsked(ask, m, links) || !hasWord(m, words)) continue;
    const fit = links.filter((l) => !spent(l.href) && (!ask.host || onHost(l.href, ask.host)));
    const want = ask.reset ? RESET_LINK : VERIFY_LINK;
    const link =
      fit.find((l) => want.test(`${l.text} ${l.href}`)) ?? (ask.host ? fit[0] : undefined);
    if (link) return { link: link.href, mail: m };
  }
  return null;
}

// a reset mail that carries the new password, not a link (UKG saashr 12-21: "has been reset to X.  Please login")
const MAILED_PASSWORD =
  /(?:(?:has been|was) reset to|(?:temporary|new) password(?: is)?\s*:?)\s+(\S+)/gi;
/**
 * Not a word of the sentence: "a new password for your account" stored "for" as a login's password
 * (cn 12-26). A made password has a digit, a symbol inside, or a capital past its first letter.
 */
const looksMade = (s: string): boolean =>
  s.length >= 6 &&
  !/^https?:|[<>]|^[([]/i.test(s) &&
  /\d|[^\s\w'’.,;:!?()/-]|[a-z][A-Z]/.test(s.replace(/[.,;:!?]+$/, ""));

/** The password a reset mail holds itself: newest reset mail in the window with a word. Its last "." is the sentence's. */
export function mailedPassword(
  mails: readonly Message[],
  ask: Pick<LinkAsk, "since" | "match" | "skewMs">,
): { password: string; mail: Message } | null {
  const skew = ask.skewMs ?? SKEW_MS;
  const words = wordsOf(ask.match);
  for (const m of ordered(mails)) {
    if (!inWindow(m, ask.since, skew) || !RESET_MAIL.test(m.subject) || !hasWord(m, words))
      continue;
    const got = [...m.text.matchAll(MAILED_PASSWORD)]
      .map((hit) => (hit[1] ?? "").replace(/\.$/, ""))
      .find(looksMade);
    if (got) return { password: got, mail: m };
  }
  return null;
}

/** Verify mails in the window the words, the host or the spent file turned away, for the miss. */
export function unmatchedVerifyMails(mails: readonly Message[], ask: LinkAsk): string[] {
  const skew = ask.skewMs ?? SKEW_MS;
  return mails
    .filter((m) => inWindow(m, ask.since, skew) && isAsked(ask, m, linksOf(m)))
    .map((m) => `${m.from} "${m.subject}"`);
}
