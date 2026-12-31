/**
 * What the payment gate may say yes to on its own, and what it must refuse
 * before anyone is asked. The person still answers everything in between.
 * Amounts come from the element that spends ("Buy $20 of credits"); a
 * button with no amount on it is always a question. Every decision is one
 * line in the spend ledger, next to the secret audit.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { chainedFile } from "credvault";
import { registrable } from "../auth/guard.js";
import type { Approval, Approver, AskVia } from "./payment.js";

export interface Amount {
  value: number;
  /** ISO code when known (`USD`), else the symbol as seen; "" when the page did not say. */
  currency: string;
  /** A recurring amount: `day`, `month`. */
  per?: string;
}

const SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY" };
const AMOUNT =
  /(?:(US|CA|AU|NZ)?\$|€|£|¥)\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)|(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s?(USD|EUR|GBP|CAD|AUD|JPY)\b/;

/** The first money amount in a text, or null. "Buy $20 of credits" → 20 USD. */
export function amountIn(text: string): Amount | null {
  const m = AMOUNT.exec(text);
  if (!m) return null;
  if (m[2] !== undefined) {
    const symbol = m[0].trim()[0] ?? "$";
    const prefix = m[1];
    const currency =
      prefix && symbol === "U" ? "USD" : prefix ? `${prefix}D` : (SYMBOLS[symbol] ?? symbol);
    return { value: Number(m[2].replace(/,/g, "")), currency };
  }
  return { value: Number((m[3] ?? "0").replace(/,/g, "")), currency: m[4] ?? "" };
}

export const amountLine = (a: Amount): string =>
  `${a.value.toFixed(2)}${a.currency ? ` ${a.currency}` : ""}${a.per ? `/${a.per}` : ""}`;

export interface SpendPolicy {
  /** Sites the gate may answer yes for itself (never any other). */
  allow: readonly string[];
  /** One purchase at or under this, on an allowed site, is a yes without asking. 0: never. */
  autoYesUnder: number;
  /** Auto-yes stops once today's total (auto + person) would pass this. 0: no auto-yes. */
  dailyCap: number;
  /** Over this, refused outright, nobody asked. null: no ceiling. */
  hardCap: number | null;
}

export const NO_AUTO_SPEND: SpendPolicy = {
  allow: [],
  autoYesUnder: 0,
  dailyCap: 0,
  hardCap: null,
};

/**
 * `granted`: covered by a yes the person gave ahead (`spend grant`). `flow`: covered by the yes
 * that opened its payment flow (`coveredSpend`).
 */
export type Decided = "auto" | "person" | "granted" | "flow" | "cap" | "denied" | "unanswered";

export interface SpendRecord {
  at: string;
  site: string;
  url: string;
  what: string;
  amount: Amount | null;
  /** Who decided: the policy (auto, cap) or the person (person, denied). */
  decided: Decided;
  allowed: boolean;
  /** The click took money (true) or only led to it (false). Absent: not known. */
  charges?: boolean;
}

export interface SpendLedger {
  record(r: SpendRecord): Promise<void>;
  /** Newest last. */
  recent(n?: number): Promise<SpendRecord[]>;
}

/** JSON lines, 0600. Same shape as the secret audit. */
export function fileSpendLedger(path: string): SpendLedger {
  const file = chainedFile<SpendRecord>(path);
  return {
    async record(r) {
      await file.append(r);
    },
    recent: (n = 50) => file.recent(n),
  };
}

export function memorySpendLedger(): SpendLedger & { records: SpendRecord[] } {
  const records: SpendRecord[] = [];
  return {
    records,
    async record(r) {
      records.push(r);
    },
    async recent(n = 50) {
      return records.slice(-n);
    },
  };
}

/**
 * What was allowed today (UTC day of `now`), in the ledger's own units, ignoring currency. One
 * purchase is one amount: its checkout and its Pay are two rows of one site.
 */
export async function spentToday(ledger: SpendLedger, now: Date): Promise<number> {
  const day = now.toISOString().slice(0, 10);
  const purchases: { value: number; charged: boolean; whats: string[] }[] = [];
  /** The last purchase of each payment flow. */
  const last = new Map<string, (typeof purchases)[number]>();
  for (const r of await ledger.recent(1000)) {
    if (!r.allowed || !r.amount || !r.at.startsWith(day)) continue;
    const { value } = r.amount;
    const flow = flowSite(r.url);
    const p = last.get(flow);
    // The same button again, another amount or another yes after a charge is a new purchase.
    if (
      p &&
      (!p.charged ||
        (r.decided === "flow" && p.value === value && !p.whats.some((w) => w.includes(r.what))))
    ) {
      p.value = value;
      p.charged ||= r.charges !== false;
      p.whats.push(r.what);
      continue;
    }
    const next = { value, charged: r.charges !== false, whats: [r.what] };
    purchases.push(next);
    last.set(flow, next);
  }
  return purchases.reduce((sum, p) => sum + p.value, 0);
}

/**
 * A yes given ahead: "go ahead with Cloudflare, no text needed". It covers
 * one site's payment asks until it lapses, up to `max` a purchase when set
 * (then an ask with no amount on it still goes to the person). The hard
 * cap still refuses first. Each use is a `granted` line in the ledger.
 */
export interface Grant {
  site: string;
  /** Per purchase; null = any amount under the hard cap. */
  max: number | null;
  until: string;
  /** Who said so, in words. */
  note: string;
  at: string;
}

export interface Grants {
  /**
   * The live grant that covers this ask, or null. `x@wren` is covered by a grant on `x`;
   * the paying page's registrable domain (`posthog.com`) and `*` (every site) cover it too.
   */
  live(site: string, now: Date, url?: string | null): Grant | null;
  add(g: Grant): Promise<void>;
  /** Grants not yet lapsed. */
  list(now: Date): Grant[];
  /** Ends a site's grants now; how many. */
  revoke(site: string): Promise<number>;
}

const base = (site: string) => site.split("@")[0] ?? site;

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
};

/** The payment flow of a row: its page's site (`paymentFlowOf`). */
const flowSite = (url: string): string => {
  const host = hostOf(url);
  return host ? registrable(host) : url;
};

function grantsOver(load: () => Grant[], save: (g: Grant[]) => Promise<void>): Grants {
  const live = (now: Date) => load().filter((g) => Date.parse(g.until) > now.getTime());
  return {
    live: (site, now, url) => {
      const names = new Set(["*", site, base(site)]);
      const host = url ? hostOf(url) : null;
      if (host) names.add(registrable(host));
      return (
        live(now)
          .filter((g) => names.has(g.site))
          .at(-1) ?? null
      );
    },
    async add(g) {
      await save([...live(new Date(g.at)), g]);
    },
    list: live,
    async revoke(site) {
      const all = load();
      const kept = all.filter((g) => g.site !== site);
      await save(kept);
      return all.length - kept.length;
    },
  };
}

export function fileGrants(path: string): Grants {
  return grantsOver(
    () => {
      try {
        return JSON.parse(readFileSync(path, "utf8")) as Grant[];
      } catch {
        return [];
      }
    },
    async (g) => {
      writeFileSync(path, `${JSON.stringify(g, null, 1)}\n`, { mode: 0o600 });
    },
  );
}

export function memoryGrants(): Grants {
  let kept: Grant[] = [];
  return grantsOver(
    () => kept,
    async (g) => {
      kept = g;
    },
  );
}

export interface PolicedOptions {
  policy: SpendPolicy;
  ledger: SpendLedger;
  /** Yeses given ahead; absent = none. */
  grants?: Grants;
  now?: () => Date;
}

const overCeiling = (amount: Amount | null, p: SpendPolicy): boolean =>
  amount !== null && p.hardCap !== null && amount.value > p.hardCap;

/** Writes `a`'s decision as one line in the ledger. */
const writerOf = (o: PolicedOptions, a: Approval) => (decided: Decided, allowed: boolean) =>
  o.ledger.record({
    at: (o.now?.() ?? new Date()).toISOString(),
    site: a.site,
    url: a.url,
    what: a.what,
    amount: a.amount ?? null,
    decided,
    allowed,
    ...(a.charges === undefined ? {} : { charges: a.charges }),
  });

/**
 * A money act inside a payment flow a yes covers: nobody is asked, the hard ceiling still
 * refuses (false), and an act that charges or names an amount is written down.
 */
export function coveredSpend(o: PolicedOptions): (a: Approval) => Promise<boolean> {
  return async (a) => {
    const over = overCeiling(a.amount ?? null, o.policy);
    if (a.amount || a.charges) await writerOf(o, a)(over ? "cap" : "flow", !over);
    return !over;
  };
}

/**
 * The approver behind the gate: refuses over the ceiling, says yes under the
 * small cap on an allowed site, asks the person otherwise. Everything is
 * written down either way.
 */
export function policedApprover(ask: Approver, o: PolicedOptions): Approver {
  const now = o.now ?? (() => new Date());
  return async (a: Approval, via?: AskVia) => {
    const amount = a.amount ?? null;
    const write = writerOf(o, a);
    if (overCeiling(amount, o.policy)) {
      await write("cap", false);
      return false;
    }
    const grant = o.grants?.live(a.site, now(), a.url) ?? null;
    if (grant && (grant.max === null || (amount && amount.value <= grant.max))) {
      await write("granted", true);
      via?.ahead?.();
      return true;
    }
    if (
      amount &&
      o.policy.allow.includes(a.site) &&
      o.policy.autoYesUnder > 0 &&
      amount.value <= o.policy.autoYesUnder &&
      (await spentToday(o.ledger, now())) + amount.value <= o.policy.dailyCap
    ) {
      await write("auto", true);
      via?.ahead?.();
      return true;
    }
    const yes = await ask(a, via);
    await write(yes ? "person" : yes === null ? "unanswered" : "denied", yes === true);
    return yes;
  };
}
