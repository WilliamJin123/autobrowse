/**
 * Set-of-marks: a numbered box on each control in view, for a target that hints and the aria
 * tree miss (designs/2026-10-25-explore-marks.md). A mark resolves to the control's locator
 * hints and its place among their matches, so the journal and a compiled flow replay it
 * without the picture. Never a press at a point. Controls in iframes are marked too; their
 * hints carry the frame chain.
 */
import { randomBytes } from "node:crypto";
import type { ElementHandle, Frame, Locator, Page } from "playwright";
import { framesInView } from "../browser/frames.js";
import { type Hints, locateAll, planLocator } from "../browser/locate.js";
import { pageCall } from "../browser/page-world.js";

/** More boxes than this and the numbers cover the page. */
export const MAX_MARKS = 150;

export interface Mark {
  n: number;
  tag: string;
  role: string | null;
  name: string | null;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A control one frame's script found: `k` its place in that frame, the box in that frame. */
interface Raw {
  k: number;
  box: Box;
  hints: Hints;
}

/** A control on the picture: the box in the page's viewport, the hints with any frame chain. */
interface Found {
  n: number;
  box: Box;
  hints: Hints;
}

/** A mark the page no longer carries (a load, a re-render), or one never taken. */
export class StaleMark extends Error {}

/** What a failed find answers with: a miss, an ambiguous match or a stale mark. */
export const missed = (err: unknown): boolean =>
  err instanceof StaleMark ||
  (err instanceof Error &&
    (err.name === "TimeoutError" ||
      /strict mode violation|resolved to 0 elements|no usable locator hints/.test(err.message)));

/** A locator timeout in words: which target, how long; any other error as is. */
export function missText(err: unknown, hints: unknown): string {
  const first = (err instanceof Error ? err.message : String(err)).split("\n")[0] ?? "";
  if (!(err instanceof Error) || err.name !== "TimeoutError" || !hints) return first;
  const ms = /Timeout (\d+)ms/.exec(first)?.[1];
  const after = ms ? ` after ${Math.round(Number(ms) / 1000)} s` : "";
  return `no element matches ${JSON.stringify(hints)}${after}; pick one from marks`;
}

/** Where a frame's viewport starts in the page's: its element's box plus its border. */
async function offsetOf(frame: Frame): Promise<{ x: number; y: number } | null> {
  const el = await frame.frameElement().catch(() => null);
  if (!el) return null;
  try {
    const box = await el.boundingBox();
    if (!box) return null;
    const edge = await pageCall(el, "marks.edge");
    return { x: box.x + edge.l, y: box.y + edge.t };
  } catch {
    return null;
  } finally {
    await el.dispose().catch(() => undefined);
  }
}

/** Every control in view, in the page and its visible frames, numbered top to bottom. */
async function findAll(page: Page, attr: string): Promise<Found[]> {
  const frames: Array<{ frame: Frame; chain: string | null; at: { x: number; y: number } }> = [
    { frame: page.mainFrame(), chain: null, at: { x: 0, y: 0 } },
  ];
  for (const { frame, chain } of await framesInView(page)) {
    const at = await offsetOf(frame);
    if (at) frames.push({ frame, chain, at });
  }
  const view = page.viewportSize() ?? {
    width: Number.POSITIVE_INFINITY,
    height: Number.POSITIVE_INFINITY,
  };
  const all: Array<Omit<Found, "n"> & { f: number; k: number }> = [];
  for (const [f, { frame, chain, at }] of frames.entries()) {
    // A frame that went away between the list and the read has no marks.
    const raw: Raw[] = await pageCall(frame, "marks.find", { attr, max: MAX_MARKS }).catch(
      () => [],
    );
    const inView = raw
      .map(({ k, box, hints: h }) => ({
        f,
        k,
        box: { ...box, x: box.x + at.x, y: box.y + at.y },
        hints: chain ? { ...h, frame: chain } : h,
      }))
      .filter(
        ({ box }) =>
          box.x + box.w > 0 && box.y + box.h > 0 && box.x < view.width && box.y < view.height,
      );
    if (!chain || !inView.length) {
      all.push(...inView);
      continue;
    }
    // A dialog in the page over the frame hides its controls.
    const onTop = await pageCall(
      page,
      "marks.framesOnTop",
      inView.map(({ box }): [number, number] => [
        Math.min(Math.max(box.x + box.w / 2, 0), view.width - 1),
        Math.min(Math.max(box.y + box.h / 2, 0), view.height - 1),
      ]),
    ).catch(() => inView.map(() => false));
    all.push(...inView.filter((_, i) => onTop[i]));
  }
  all.sort((a, b) => Math.round(a.box.y / 8) - Math.round(b.box.y / 8) || a.box.x - b.box.x);
  const kept = all.slice(0, MAX_MARKS).map((m, i) => ({ ...m, n: i + 1 }));
  for (const [f, { frame }] of frames.entries()) {
    const numbers = Object.fromEntries(kept.filter((m) => m.f === f).map((m) => [m.k, m.n]));
    await pageCall(frame, "marks.number", { attr, numbers }).catch(() => undefined);
  }
  return kept.map(({ n, box, hints: h }) => ({ n, box, hints: h }));
}

/** Mark n's colour is `MARK_COLOURS[n % length]`: the shot and the overlay draw the same box. */
export const MARK_COLOURS = ["#e5484d", "#0090ff", "#30a46c", "#f76b15", "#8e4ec6", "#d6409f"];

/**
 * One session's marks: the last picture's controls, and how to act on one of them. The scripts
 * run in Patchright's isolated world: the page shares the DOM, never these functions.
 */
/**
 * Where the element carrying `attr`=`n` sits among `all`'s matches; -1 when none.
 * Read per element, through the same frame lookup a click uses: on Costco's card iframes
 * (WA-1235) `evaluateAll` threw "Unable to adopt element handle from a different document".
 */
async function markIndex(all: Locator, attr: string, n: string): Promise<number> {
  const count = Math.min(await all.count(), MAX_MATCHES);
  for (let i = 0; i < count; i++)
    if (
      (await all
        .nth(i)
        .getAttribute(attr, { timeout: 1_000 })
        .catch(() => null)) === n
    )
      return i;
  return -1;
}

/** Page px out of view, above and below: only controls in view are marked. */
export interface Scroll {
  above: number;
  below: number;
}

export async function scrollOf(page: Page): Promise<Scroll | undefined> {
  const s = await pageCall(page, "marks.scroll").catch(() => null);
  if (!s) return undefined;
  const out = { above: Math.round(s.y), below: Math.max(0, Math.round(s.h - s.y - s.view)) };
  return out.above || out.below ? out : undefined;
}

/** Matches read for a mark's place; a looser try past this many is no use as `nth`. */
const MAX_MATCHES = 300;

export function marksFor() {
  // A random attribute name: the page sees a tag on its controls, never one that names us.
  const attr = `data-m${randomBytes(4).toString("hex")}`;
  let taken = new Map<number, Hints>();
  return {
    /** Numbers the controls in view, shoots the page with the boxes on, takes the boxes away. */
    async take(
      page: Page,
      shoot: () => Promise<string>,
      /** Before the boxes go on: the clean page, for a run's record. */
      clean?: () => Promise<unknown>,
    ): Promise<{ file: string; marks: Mark[]; boxes: Box[]; scroll?: Scroll }> {
      const found = await findAll(page, attr);
      const scroll = await scrollOf(page);
      taken = new Map(found.map((f) => [f.n, f.hints]));
      await clean?.();
      // boxes measured again as drawn: the page may have moved since the find (HackerRank's panels)
      const drawn: Box[] = await pageCall(page, "marks.layer", {
        name: `${attr}-layer`,
        attr,
        colours: MARK_COLOURS,
        found,
      });
      try {
        return {
          file: await shoot(),
          ...(scroll ? { scroll } : {}),
          boxes: drawn,
          marks: found.map(({ n, hints: h }) => ({
            n,
            tag: h.tag ?? "",
            role: h.role ?? null,
            name: h.name ?? null,
          })),
        };
      } finally {
        await pageCall(page, "marks.layer", {
          name: `${attr}-layer`,
          colours: MARK_COLOURS,
          found: null,
        }).catch(() => undefined);
      }
    },
    /**
     * Mark `n` as hints a flow replays: the control's own, with `nth` its place among their
     * matches. When its name finds nothing (a name the page computes another way), its role,
     * then its tag. Stale when the page no longer carries the mark.
     */
    async hints(page: Page, n: number): Promise<Hints> {
      const h = taken.get(n);
      if (!h) throw new StaleMark(`no mark ${n}: take marks first ({"cmd":"marks"})`);
      const root = h.frame ? page.frameLocator(h.frame) : page;
      const { nth: _, ...own } = h;
      if (!(await root.locator(`[${attr}="${n}"]`).count())) {
        // A re-render took the tag: the control's own hints, if they still find it alone.
        if (
          planLocator(own) &&
          (await locateAll(page, own)
            .count()
            .catch(() => 0)) === 1
        )
          return own;
        throw new StaleMark(`mark ${n} is stale (the page changed): take marks again`);
      }
      const tries: Hints[] = [own];
      const frame = own.frame ? { frame: own.frame } : {};
      if (own.role) tries.push({ tag: own.tag, role: own.role, ...frame });
      if (own.tag) tries.push({ tag: own.tag, css: own.tag, ...frame });
      for (const t of tries) {
        if (!planLocator(t)) continue;
        const i = await markIndex(locateAll(page, t), attr, String(n));
        if (i >= 0) return i ? { ...t, nth: i } : t;
      }
      throw new StaleMark(`mark ${n}: no locator finds it; take marks again`);
    },
  };
}

/**
 * A ref from an `ai` aria snapshot (`e12`, `f1e3` in a frame) as hints a flow replays: the
 * element's own, its frame chain, `nth` among their matches. A ref dies when its element goes or its role or name changes.
 */
export async function refHints(page: Page, ref: string): Promise<Hints> {
  const find = () =>
    page
      .locator(`aria-ref=${ref}`)
      .elementHandle({ timeout: 2_000 })
      .catch(() => null);
  let el = await find();
  if (!el) {
    // any plain ariaSnapshot (meter, watch, flow) replaces the stored ai one; refs stick to their element, so a fresh ai snapshot brings a live ref back
    await page.ariaSnapshot({ mode: "ai", timeout: 5_000 }).catch(() => null);
    el = await find();
  }
  if (!el) throw new StaleMark(`ref ${ref} is stale (the page changed): take aria again`);
  return elementHints(page, el, `ref ${ref}`);
}

/**
 * The element under a page point (viewport CSS px) as hints, and the point inside it from its
 * top-left: a point click journals and replays as its element (WA-1551). An iframe stays the
 * iframe; null off the viewport.
 */
export async function pointHints(
  page: Page,
  point: { x: number; y: number },
): Promise<{ hints: Hints; at: { x: number; y: number } } | null> {
  const attr = `data-p${randomBytes(4).toString("hex")}`;
  const at = await pageCall(page, "marks.atPoint", { ...point, attr }).catch(() => null);
  if (!at) return null;
  const el = await page
    .locator(`[${attr}]`)
    .elementHandle({ timeout: 2_000 })
    .catch(() => null);
  if (!el) return null;
  await pageCall(el, "marks.mark", { name: attr, value: null }).catch(() => undefined);
  return { hints: await elementHints(page, el, `the point ${point.x},${point.y}`), at };
}

/** One element's own hints, its frame chain, `nth` among their matches; disposes `el`. */
async function elementHints(page: Page, el: ElementHandle, what: string): Promise<Hints> {
  const attr = `data-r${randomBytes(4).toString("hex")}`;
  try {
    const frame = await el.ownerFrame();
    let chain: string | null = null;
    if (frame && frame !== page.mainFrame()) {
      chain = (await framesInView(page)).find((f) => f.frame === frame)?.chain ?? null;
      if (!chain) throw new StaleMark(`${what}: its frame has no selector; use marks`);
    }
    await pageCall(el, "marks.mark", { name: attr, value: "1" });
    const found: Hints | null = await pageCall(frame ?? page.mainFrame(), "marks.tagged", attr);
    if (!found) throw new StaleMark(`${what} is stale (the page changed): look again`);
    const { nth: _, ...bare } = found;
    const own: Hints = chain ? { ...bare, frame: chain } : bare;
    const at = chain ? { frame: chain } : {};
    const tries: Hints[] = [own];
    if (own.role) tries.push({ tag: own.tag, role: own.role, ...at });
    if (own.tag) tries.push({ tag: own.tag, css: own.tag, ...at });
    for (const t of tries) {
      if (!planLocator(t)) continue;
      const i = await markIndex(locateAll(page, t), attr, "1");
      if (i >= 0) return i ? { ...t, nth: i } : t;
    }
    throw new StaleMark(`${what}: no locator finds it; use marks`);
  } finally {
    await pageCall(el, "marks.mark", { name: attr, value: null }).catch(() => undefined);
    await el.dispose().catch(() => undefined);
  }
}
