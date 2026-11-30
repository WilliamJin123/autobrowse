/**
 * Plain hints that name more than one control on screen: explore acts on none and answers every
 * match in the forms the agent reads (an aria line with its ref, the row's text, the HTML), so
 * the agent picks (William, 11-30, WA-1468). Refs, marks and `nth` already name one.
 */
import type { Locator, Page } from "playwright";
import { type Hints, locateAll, planLocator } from "../browser/locate.js";
import { pageFn } from "../browser/page-fn.js";

/** Matches looked at for visibility; more than this and the hints say nothing. */
const MAX_SEEN = 40;
/** Matches answered; the agent narrows the hints past this. */
const MAX_SHOWN = 8;
const TEXT_MAX = 200;
const HTML_MAX = 300;

/** One visible match: `ref` for `hints:{ref}`, `nth` its place among all matches (hidden too). */
export interface TargetMatch {
  ref: string | null;
  nth: number;
  aria: string;
  row: string | null;
  html: string;
}

export class AmbiguousTarget extends Error {
  readonly hints: Hints;
  readonly matches: TargetMatch[];
  readonly visible: number;
  constructor(hints: Hints, matches: TargetMatch[], visible: number) {
    super(
      `ambiguous: ${JSON.stringify(hints)} matches ${visible} visible elements; nothing was done`,
    );
    this.name = "AmbiguousTarget";
    this.hints = hints;
    this.matches = matches;
    this.visible = visible;
  }
}

/** Box and style only: Playwright's own `isVisible` rule, for all matches in one call. */
const SHOWN = pageFn<undefined, boolean[]>(`(els) => els.map((e) => {
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden";
})`);

/** The nearest ancestor whose text says more than the element's own (a table row, a card). */
const AROUND = pageFn<number, string | null>(`(e, max) => {
  const own = (e.textContent || "").replace(/\\s+/g, " ").trim();
  let p = e.parentElement;
  for (let i = 0; p && i < 6 && p !== document.body; i++, p = p.parentElement) {
    const t = (p.innerText || p.textContent || "").replace(/\\s+/g, " ").trim();
    if (t && t !== own) return t.slice(0, max);
  }
  return null;
}`);

const HTML_OF = pageFn<number, string>(
  `(e, max) => e.outerHTML.replace(/\\s+/g, " ").slice(0, max)`,
);

async function matchOf(loc: Locator, nth: number, framed: boolean): Promise<TargetMatch> {
  const line = await loc
    .ariaSnapshot({ mode: "ai", timeout: 2_000 } as never)
    .then((t) => (t.split("\n")[0] ?? "").replace(/^-\s*/, "").replace(/:$/, ""))
    .catch(() => "");
  // a frame's snapshot numbers refs without the page's `f1` prefix: no ref there, `nth` serves
  const ref = framed ? null : (/\[ref=((?:f\d+)?e\d+)\]/.exec(line)?.[1] ?? null);
  const [row, html] = await Promise.all([
    loc.evaluate(AROUND, TEXT_MAX).catch(() => null),
    loc.evaluate(HTML_OF, HTML_MAX).catch(() => ""),
  ]);
  return { ref, nth, aria: line.replace(/\s*\[ref=[^\]]+\]/, ""), row, html };
}

/**
 * The hints to act on. One visible match among hidden ones: its `nth`. None yet: as given (the
 * act waits for it). Two or more: `AmbiguousTarget`, with each match.
 */
export async function oneTarget(page: Page, hints: Hints): Promise<Hints> {
  if (hints.nth != null || !planLocator(hints)) return hints;
  const all = locateAll(page, hints);
  const n = await all.count().catch(() => 0);
  if (n <= 1) return hints;
  const shown = await all
    .evaluateAll(SHOWN)
    .then((v) =>
      v
        .slice(0, MAX_SEEN)
        .map((s, i) => (s ? i : -1))
        .filter((i) => i >= 0),
    )
    .catch(() => [] as number[]);
  if (shown.length === 0) return hints;
  if (shown.length === 1) return shown[0] ? { ...hints, nth: shown[0] } : hints;
  const matches = await Promise.all(
    shown.slice(0, MAX_SHOWN).map((i) => matchOf(all.nth(i), i, !!hints.frame)),
  );
  throw new AmbiguousTarget(hints, matches, shown.length);
}
