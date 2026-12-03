/**
 * Read a feed the way a person does: read what is on screen, scroll most of
 * a screen (never the same distance, now and then a look back up), read again. Feeds (X, LinkedIn, Instagram) render only the rows
 * near the viewport, so rows are kept by key as they pass. It stops at
 * `max` rows, at a row `stop` says is already known (a cursor: the newest
 * id the caller holds), or when a few scrolls in a row bring nothing new.
 */
import type { FlowPage } from "./flow.js";
import { chance, drawLog, drawMs, type Random } from "./human/draw.js";
import { pageCall } from "./page-world.js";

export interface ScrollCollect<T> {
  /** The rows on screen now, in page order. */
  read: () => Promise<T[]>;
  key: (row: T) => string;
  max: number;
  /** True for a row the caller already has: collection ends there, the row left out. */
  stop?: (row: T) => boolean;
  /** Rows `stop` is never asked about and that are left out of nothing (a pinned post above the feed). */
  skip?: (row: T) => boolean;
  /** Scrolls in a row with nothing new before the feed counts as ended. */
  idle?: number;
  /** How far one scroll goes, as a share of the window. */
  screens?: number;
  /** How to scroll once instead of the wheel (a dialog's own list box). */
  scroll?: () => Promise<void>;
  /** ms to let new rows load after a scroll. */
  settleMs?: number;
  /** A step with nothing new: load more by hand ("Show more results"); true when it did. Once a dry spell. */
  more?: () => Promise<boolean>;
  /** Tests: a fixed source for the step's draws. */
  random?: Random;
}

export interface Collected<T> {
  rows: T[];
  /** Why it stopped: enough rows, the cursor was reached, or the feed ran out. */
  ended: "max" | "cursor" | "end";
}

const IDLE = 3;
const SCREENS = 0.85;
const SETTLE_MS = 1_200;
/** No feed read goes on forever, whatever `max` says. */
const MOST_SCROLLS = 200;
/** One step's share of `screens`: a person never moves the same distance twice. */
const STRIDE: [number, number] = [0.75, 1.2];
/** A glance at what came in, ms, on top of the settle; now and then a post is read through. */
const GLANCE: [number, number] = [400, 2_500];
const READ: [number, number] = [3_000, 8_000];
const READ_ODDS = 0.12;
/** Now and then a look back up, then down again to where it was. */
const BACK_ODDS = 0.07;
const BACK: [number, number] = [0.3, 0.7];

/** What a scroll read needs: the main page or a read tab. */
export type Scrollable = Pick<FlowPage, "page" | "scroll" | "wait">;

export async function scrollCollect<T>(fp: Scrollable, o: ScrollCollect<T>): Promise<Collected<T>> {
  const random = o.random ?? Math.random;
  const rows = new Map<string, T>();
  let idle = 0;
  let pressed = false;
  for (let i = 0; i < MOST_SCROLLS; i++) {
    let fresh = 0;
    for (const row of await o.read()) {
      const k = o.key(row);
      if (rows.has(k)) continue;
      const skipped = o.skip?.(row) ?? false;
      if (!skipped && o.stop?.(row)) return { rows: [...rows.values()], ended: "cursor" };
      rows.set(k, row);
      fresh++;
      if (rows.size >= o.max) return { rows: [...rows.values()], ended: "max" };
    }
    if (fresh) idle = 0;
    else if (!pressed && o.more && (await o.more())) pressed = true;
    else idle++;
    if (fresh) pressed = false;
    if (idle >= (o.idle ?? IDLE)) break;
    if (o.scroll) await o.scroll();
    else {
      const height = await pageCall(fp.page, "doc.viewHeight").catch(() => 800);
      if (i > 1 && chance(BACK_ODDS, random)) {
        const back = Math.round(height * drawLog(BACK, random));
        await fp.scroll(-back);
        await fp.wait(drawMs(GLANCE, random));
        await fp.scroll(back);
      }
      await fp.scroll(Math.round(height * (o.screens ?? SCREENS) * drawLog(STRIDE, random)));
    }
    const look = chance(READ_ODDS, random) ? READ : GLANCE;
    await fp.wait((o.settleMs ?? SETTLE_MS) + drawMs(look, random));
  }
  return { rows: [...rows.values()], ended: "end" };
}
