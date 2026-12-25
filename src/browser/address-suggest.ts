/**
 * The live view's address autofill: the profile's own history, then Google's suggestions, as
 * Chrome's omnibox does (designs/2026-11-25-live-view.md "Address autofill").
 */
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publicDnsFetch } from "../reach/fetch.js";

export type SuggestKind = "history" | "site" | "search";

export interface SuggestRow {
  kind: SuggestKind;
  /** What ↩ opens. */
  url: string;
  /** history, site: the page title (may be empty); search: the query. */
  title: string;
}

export interface Suggestions {
  rows: SuggestRow[];
  /** The full text the field may complete to (the top history row's host or URL), or null. */
  inline: string | null;
}

export interface AddressSuggest {
  suggest(q: string): Promise<Suggestions>;
}

export interface AddressSuggestOptions {
  /** The profile's user data dir; null = no history. */
  profileDir: string | null;
  /** Google's suggest endpoint; off sends nothing out (`liveViewSuggest`). */
  google: boolean;
  fetch?: typeof fetch;
  now?: () => number;
}

interface Visit {
  url: string;
  /** url minus scheme and `www.`, lower case */
  bare: string;
  host: string;
  title: string;
  words: string[];
}

const HISTORY_MS = 10 * 60_000;
// rows read from History, by Chrome's own order; the long tail never ranks
const HISTORY_ROWS = 5000;
const MAX_HISTORY = 4;
const MAX_SEARCH = 4;
const GOOGLE_MS = 1500;

const strip = (u: string) => u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^www\./i, "");
const wordsOf = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** What the address field's text opens: a URL as typed, a host, or a Google search. */
export function addressTarget(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ||
    /^(about|data|file|chrome|view-source|mailto):/i.test(s)
  )
    return s;
  // host[:port][/path]: localhost and IPs over http, as Chrome
  const m =
    /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\]|(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,})(:\d{1,5})?([/?#]\S*)?$/iu.exec(
      s,
    );
  if (m) {
    const local = /^(localhost|\d|\[)/i.test(m[1] ?? "");
    return `${local ? "http" : "https"}://${s}`;
  }
  return googleSearch(s);
}

export const googleSearch = (q: string) =>
  `https://www.google.com/search?q=${encodeURIComponent(q)}`;

/** Looks like an address, not words: nothing to ask Google. */
const urlLike = (q: string) => !/\s/.test(q) && (/[/:]/.test(q) || /\.[a-z]{2,}/i.test(q));

export function addressSuggest(o: AddressSuggestOptions): AddressSuggest {
  const now = o.now ?? Date.now;
  const fetchFn = o.fetch ?? publicDnsFetch;
  let visits: Visit[] = [];
  let readAt = Number.NEGATIVE_INFINITY;

  const history = async (): Promise<Visit[]> => {
    if (!o.profileDir || now() - readAt < HISTORY_MS) return visits;
    readAt = now();
    visits = await readHistory(join(o.profileDir, "Default", "History"));
    return visits;
  };

  const fromHistory = async (q: string): Promise<{ rows: SuggestRow[]; inline: string | null }> => {
    const ql = q.toLowerCase();
    const terms = wordsOf(q);
    const starts: Visit[] = [];
    const rest: Visit[] = [];
    for (const v of await history()) {
      if (!/\s/.test(ql) && v.bare.startsWith(ql)) starts.push(v);
      else if (terms.length && terms.every((t) => v.words.some((w) => w.startsWith(t))))
        rest.push(v);
      if (starts.length >= MAX_HISTORY) break;
    }
    const top = starts[0];
    const inline = !top
      ? null
      : top.host.startsWith(ql) && ql.length < top.host.length
        ? top.host
        : top.bare.replace(/\/$/, "").length > ql.length
          ? top.bare.replace(/\/$/, "")
          : null;
    const rows = [...starts, ...rest]
      .slice(0, MAX_HISTORY)
      .map((v): SuggestRow => ({ kind: "history", url: v.url, title: v.title }));
    return { rows, inline };
  };

  const fromGoogle = async (q: string): Promise<SuggestRow[]> => {
    if (!o.google || urlLike(q) || q.length > 200) return [];
    const u = `https://suggestqueries.google.com/complete/search?client=chrome&ie=utf-8&oe=utf-8&q=${encodeURIComponent(q)}`;
    try {
      const res = await fetchFn(u, { signal: AbortSignal.timeout(GOOGLE_MS) });
      if (!res.ok) return [];
      return parseGoogle(await res.json());
    } catch {
      return [];
    }
  };

  return {
    async suggest(raw) {
      const q = raw.trim();
      if (!q) return { rows: [], inline: null };
      const [h, g] = await Promise.all([
        Promise.resolve().then(() => fromHistory(q)),
        fromGoogle(q),
      ]);
      const seen = new Set(h.rows.map((r) => strip(r.url).replace(/\/$/, "")));
      const search = g
        .filter((r) => !seen.has(strip(r.url).replace(/\/$/, "")))
        .slice(0, MAX_SEARCH);
      // the typed words themselves lead the searches, as Chrome
      if (
        !urlLike(q) &&
        !search.some((r) => r.kind === "search" && r.title.toLowerCase() === q.toLowerCase())
      )
        search.unshift({ kind: "search", url: googleSearch(q), title: q });
      return { rows: [...h.rows, ...search.slice(0, MAX_SEARCH)], inline: h.inline };
    },
  };
}

/** Google's `client=chrome` reply: [q, [texts], [descriptions], [], {"google:suggesttype": [...]}] */
export function parseGoogle(body: unknown): SuggestRow[] {
  if (!Array.isArray(body) || !Array.isArray(body[1])) return [];
  const texts = body[1] as unknown[];
  const descs = Array.isArray(body[2]) ? (body[2] as unknown[]) : [];
  const meta = (body[4] ?? {}) as Record<string, unknown>;
  const types = Array.isArray(meta["google:suggesttype"])
    ? (meta["google:suggesttype"] as unknown[])
    : [];
  const rows: SuggestRow[] = [];
  texts.forEach((t, i) => {
    if (typeof t !== "string" || !t) return;
    if (types[i] === "NAVIGATION") {
      const url = /^https?:\/\//i.test(t) ? t : `https://${t}`;
      rows.push({
        kind: "site",
        url,
        title: typeof descs[i] === "string" ? (descs[i] as string) : "",
      });
    } else rows.push({ kind: "search", url: googleSearch(t), title: t });
  });
  return rows;
}

/** Chrome locks the live file: read a copy, then drop it. */
async function readHistory(file: string): Promise<Visit[]> {
  if (!existsSync(file)) return [];
  // loaded here: the runtime is a big import, and every command that reads sign-ins reaches this file
  const { openDatabase } = await import("../runtime/index.js");
  const dir = mkdtempSync(join(tmpdir(), "ab-history-"));
  try {
    const copy = join(dir, "History");
    copyFileSync(file, copy);
    const db = openDatabase(copy);
    try {
      const rows = db
        .prepare(
          `SELECT url, title FROM urls
           WHERE hidden = 0 AND (url LIKE 'http://%' OR url LIKE 'https://%')
           ORDER BY typed_count DESC, visit_count DESC, last_visit_time DESC LIMIT ?`,
        )
        .all(HISTORY_ROWS) as Array<{ url: string; title: string | null }>;
      return rows.map((r) => {
        const bare = strip(r.url).toLowerCase();
        const host = bare.split(/[/?#]/)[0] ?? "";
        const title = r.title ?? "";
        return { url: r.url, bare, host, title, words: wordsOf(`${title} ${bare}`) };
      });
    } finally {
      db.close();
    }
  } catch {
    return [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
