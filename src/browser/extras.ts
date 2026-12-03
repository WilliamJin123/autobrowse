/**
 * Controls the aria snapshot leaves out but a locator still reaches
 * (designs/2026-10-27-explore-gaps.md): a control inside a closed shadow
 * root, and an element that is only clickable by script (a `cursor:
 * pointer` card, an `onclick` div) with no role. Patchright's `*` locator
 * walks closed roots; the snapshot does not. Each extra carries hints that
 * find it again, checked against the element itself, so a ref on one acts
 * like any other.
 */
import { randomBytes } from "node:crypto";
import type { Page } from "playwright";
import { type Hints, locateAll, planLocator } from "./locate.js";
import { type PageResult, pageCallAll } from "./page-world.js";

/** More than this and a feed page buries the outline. */
export const MAX_EXTRAS = 20;

export interface Extra {
  /** The control's own role; `clickable` for an element with none. */
  role: string;
  name: string;
  hints: Hints;
  why: "closed-shadow" | "pointer";
}

/** What the tree already shows as a ref: an element like these is never an extra. */
const CONTROL =
  "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=combobox], [role=textbox], [role=searchbox], [role=slider], [role=spinbutton], [role=treeitem], [role=listbox]";

/** Raw finds from the page, before their hints are checked. */
type Raw = PageResult<"extras.find">[number];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * Hints to try for one find, best first: its own, then its first line of
 * text, then its tag. The first whose matches hold the element (or a part
 * of it: a text match is the innermost) wins, with `nth` its place.
 */
function tries(r: Raw): Hints[] {
  const { nth: _, ...own } = r.hints;
  const out: Hints[] = [own];
  if (r.why === "pointer") out.push({ text: `/^\\s*${escapeRe(r.label)}/` });
  if (own.tag) out.push({ tag: own.tag, css: own.tag });
  return out;
}

/** The page's extras, top-level document and its shadow roots; iframes are not searched. */
export async function extrasOf(page: Page, max = MAX_EXTRAS): Promise<Extra[]> {
  const attr = `data-x${randomBytes(4).toString("hex")}`;
  const raw = await pageCallAll(page.locator("*"), "extras.find", {
    attr,
    max,
    control: CONTROL,
  }).catch(() => [] as Raw[]);
  const out: Extra[] = [];
  try {
    for (const r of raw) {
      for (const t of tries(r)) {
        if (!planLocator(t)) continue;
        const i = await pageCallAll(locateAll(page, t), "extras.indexIn", {
          attr,
          k: String(r.k),
        }).catch(() => -1);
        if (i < 0) continue;
        out.push({
          role: r.why === "pointer" ? "clickable" : (r.hints.role ?? r.hints.tag ?? "generic"),
          name: r.label,
          hints: i ? { ...t, nth: i } : t,
          why: r.why,
        });
        break;
      }
    }
  } finally {
    await pageCallAll(page.locator(`[${attr}]`), "extras.unmark", attr).catch(() => undefined);
  }
  return out;
}
