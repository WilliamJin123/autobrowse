/**
 * Human hands: the one door every browser act goes through.
 *
 * A flow, a compiled workflow, the explore console and the agent all say
 * the same four things — think, click, type, press — and `Hands` decides
 * how a person would do them. Sites watch for the other kind: instant
 * clicks on the exact centre, a pointer that teleports, every key 50ms
 * apart. So:
 *
 *   think  a pause to read the page; sometimes the hand wanders meanwhile,
 *          a few stops near and far, trembling as a hand does
 *   click  a control off screen is wheeled to, flick by flick; then a
 *          curved, eased reach to a spot near the middle of the control,
 *          sometimes stopping part way; a beat of hover, the button held
 *          down a moment. Every pause drifts a pixel or so, as a resting
 *          hand does
 *   type   runs of fast and slow keys, beats between words and after
 *          punctuation, the odd stall mid-word, the odd slip onto the key
 *          next door, backed out with Backspace; long text is pasted
 *   press  one key, held down like a key is
 *   paste  a value that arrives whole, as autofill or a password manager
 *          puts it: the field clicked, a beat, the text in at once
 *   slide  a slider's handle pressed and carried right: a quick start, a long
 *          ease out, a little past and back, 0.8–2 s whatever the pace
 *
 * The details live beside this file (typing.ts, mouse.ts, scroll.ts, draw.ts) as
 * pure plans with no page in them; this file only plays them. Every click
 * still ends in Playwright's own click at the chosen spot, so its checks
 * (visible, enabled, not covered, inside an iframe) stand; any trouble in
 * the human part falls back to the plain act, never to a failure.
 *
 * `handsFor(null)` is instant hands: demos, tests, a console answering at once.
 * `handsFor(pace, random, log)` also says each act to `log` as it happens (a
 * pointer step, a press, a key, a wheel step), on the epoch-ms clock: a film
 * draws its cursor and plays its sounds from that (`browser/film.ts`). Each key
 * of a text `hidden` names (a password) goes to `log` as `•`.
 * `showPointer` draws the pointer on the page (a dot), to watch a headed run;
 * it puts an element in the page, so it is for watching, never for real runs.
 *
 * This folder imports nothing from autobrowse but the page world (`../page-world.ts`, a
 * leaf: Playwright's types and generated page code). Its page code lives in src/page/hands.ts.
 */
import type { BrowserContext, ElementHandle, Locator, Page } from "playwright";
import { pageCall, pageInit } from "../page-world.js";
import { chance, drawMs, type Random } from "./draw.js";
import {
  aimPoint,
  type Box,
  type MouseStyle,
  mousePath,
  type Point,
  restAt,
  slidePath,
  wanderPath,
} from "./mouse.js";
import { type ScrollDevice, type ScrollStyle, scrollPlan } from "./scroll.js";
import { BACKSPACE, type TypingStyle, typingPlan } from "./typing.js";

export { drawMs, freshSeed, seeded } from "./draw.js";
export type { MouseStyle, PathStep, SlideStyle } from "./mouse.js";
export { aimPoint, mousePath, restAt, SLIDE, slidePath, tremor, wanderPath } from "./mouse.js";
export type { ScrollDevice, ScrollPlanOptions, ScrollStyle, WheelStep } from "./scroll.js";
export { scrollPlan } from "./scroll.js";
export type { Keystroke, TypingStyle } from "./typing.js";
export { BACKSPACE, typingPlan } from "./typing.js";

export interface Pace {
  /** Reading the page before an act, ms. */
  think: [number, number];
  /** Chance the hand drifts while thinking. */
  drift: number;
  typing: TypingStyle;
  mouse: MouseStyle;
  scroll: ScrollStyle;
  /** Draw the pointer on the page, to watch a headed run. */
  showPointer?: boolean;
}

/** A careful person's timings; `HUMAN_PACE` is this, brisker. */
export const CALM_PACE: Pace = {
  think: [350, 1_600],
  drift: 0.35,
  typing: {
    hold: [45, 120],
    gap: [55, 170],
    run: [3, 11],
    tempo: [0.55, 1.9],
    wordBeat: 0.18,
    beat: [180, 900],
    stall: 0.015,
    stallMs: [500, 1_800],
    pasteOver: 400,
    typo: 0.025,
    typoRun: [1, 3],
    notice: [180, 650],
    erase: [70, 160],
  },
  mouse: {
    reach: [90, 170],
    perBit: [80, 140],
    overshoot: 0.2,
    overshootBy: [0.03, 0.09],
    hover: [70, 260],
    hold: [45, 130],
    tremor: 0.8,
    wanderStops: [1, 4],
    wanderRest: [60, 700],
    hesitate: 0.2,
    hesitateMs: [80, 450],
    jitter: 0.6,
    jitterGap: [30, 200],
  },
  scroll: {
    notch: [85, 125],
    flick: [2, 6],
    gap: [18, 70],
    look: [250, 1_100],
    most: 6_000,
    trackpad: 0.7,
    swipe: [220, 760],
    frame: [8, 18],
    backOdds: 0.12,
    back: [60, 220],
    overOdds: 0.2,
    over: [80, 260],
  },
};

type Range = [number, number];
const by = (r: Range, k: number): Range => [Math.round(r[0] / k), Math.round(r[1] / k)];

/** Every ms range `k` times shorter; chances, counts and pixels stay, so the shape a site watches is the same. */
export function brisk(p: Pace, k: number): Pace {
  const t = p.typing;
  const m = p.mouse;
  const s = p.scroll;
  return {
    ...p,
    think: by(p.think, k),
    typing: {
      ...t,
      hold: by(t.hold, k),
      gap: by(t.gap, k),
      beat: by(t.beat, k),
      stallMs: by(t.stallMs, k),
      notice: by(t.notice, k),
      erase: by(t.erase, k),
    },
    mouse: {
      ...m,
      reach: by(m.reach, k),
      perBit: by(m.perBit, k),
      hover: by(m.hover, k),
      hold: by(m.hold, k),
      wanderRest: by(m.wanderRest, k),
      hesitateMs: by(m.hesitateMs, k),
      jitterGap: by(m.jitterGap, k),
    },
    scroll: { ...s, gap: by(s.gap, k), look: by(s.look, k) },
  };
}

/** Twice the calm pace (William 10-28: "I move really fast"). */
const brisker = brisk(CALM_PACE, 2);
/** Key holds stay a fast typist's (60–90 ms); halved they read as a machine. */
export const HUMAN_PACE: Pace = { ...brisker, typing: { ...brisker.typing, hold: [65, 95] } };

/** The hub's preset speeds (WA-1503); any step of PACE_STEP from PACE_MIN to PACE_MAX is allowed (WA-1554). */
export const PACE_STEPS = [0.5, 1, 1.5, 2, 4] as const;
export const PACE_MIN = 0.25;
export const PACE_MAX = 4;
/** YouTube's custom speed step. */
export const PACE_STEP = 0.25;
// per context: a run's tabs share one speed; the seed and the scroll device stay
const paces = new WeakMap<BrowserContext, number>();

/** Set how fast this context's hands go: 2 is twice as fast; null or 1 is the base pace. Snapped to PACE_STEP, clamped to 0.25×..4×. */
export function setPace(context: BrowserContext, k: number | null): void {
  const at =
    k == null || !Number.isFinite(k)
      ? 1
      : Math.min(PACE_MAX, Math.max(PACE_MIN, Math.round(k / PACE_STEP) * PACE_STEP));
  if (at === 1) paces.delete(context);
  else paces.set(context, at);
}

/** The speed factor set on this page's context; 1 when none. */
export function paceOf(page: Page): number {
  try {
    return paces.get(page.context()) ?? 1;
  } catch {
    return 1;
  }
}

/** `base` at speed `k`; key holds never go under the base's (shorter reads as a machine). */
export function paced(base: Pace, k: number): Pace {
  if (k === 1) return base;
  const p = brisk(base, k);
  return k > 1 ? { ...p, typing: { ...p.typing, hold: base.typing.hold } } : p;
}

/**
 * For a film: the pace of a demo. No slips, no stalls, no wander while
 * reading; keys at a steady clip, a calm reach a viewer can follow.
 */
export const FILM_PACE: Pace = {
  think: [450, 900],
  drift: 0,
  typing: {
    ...CALM_PACE.typing,
    hold: [40, 70],
    gap: [50, 85],
    tempo: [0.9, 1.1],
    wordBeat: 0.08,
    beat: [120, 260],
    stall: 0,
    pasteOver: 600,
    typo: 0,
  },
  mouse: {
    ...CALM_PACE.mouse,
    reach: [260, 360],
    perBit: [110, 150],
    overshoot: 0,
    hover: [180, 280],
    hold: [70, 110],
    tremor: 0.3,
    hesitate: 0,
    jitter: 0.2,
  },
  scroll: { ...CALM_PACE.scroll, look: [500, 900] },
};

/** What a hand did, when (epoch ms): page px, as the page's own events say them. */
export type HandEvent =
  | { kind: "move" | "down" | "up"; t: number; x: number; y: number }
  | { kind: "key"; t: number; key: string }
  | { kind: "scroll"; t: number; dy: number; dx?: number }
  /** The control a click or a type acts on. */
  | { kind: "focus"; t: number; box: { x: number; y: number; w: number; h: number } };

export type HandsLog = (page: Page, e: HandEvent) => void;

/** One typed text: keys sent, the plan's time and the real time. The gap is the driver's and the browser's lag. */
export interface Typed {
  keys: number;
  plannedMs: number;
  ms: number;
}

const unlogged: HandsLog = () => {};
/** What the hands log shows for a key of a secret. */
const HIDDEN_KEY = "•";

/** How long a paste tries the click before it focuses the field instead. */
const COVERED_MS = 3_000;

export interface ActTimeout {
  timeout: number;
}

/** A control, or a whole page — meaning whatever has focus there. */
export type KeyTarget = Locator | Page;

const isPage = (t: KeyTarget): t is Page => "keyboard" in t;

/** Keys held through a click or a wheel: shift-click, ⌘-click, ⌃/⌘-wheel to zoom a canvas (WA-1551). */
export type Modifier = "Alt" | "Control" | "ControlOrMeta" | "Meta" | "Shift";
/** How a click presses: `count` 2 is a double click; `button` right opens a context menu. */
export interface Press {
  count?: number | undefined;
  button?: "left" | "right" | "middle" | undefined;
  modifiers?: Modifier[] | undefined;
}
/** How a wheel goes: `dx` sideways; `at` a page point the pointer goes to first; `modifiers` held through it. */
export interface WheelWay {
  over?: Locator | undefined;
  dx?: number;
  at?: Point;
  modifiers?: Modifier[];
}

export interface Hands {
  /** Read the page before acting. */
  think(page: Page): Promise<void>;
  /** `at`: a point inside the control (a canvas, a captcha picture), from its top-left. */
  click(target: Locator, o: ActTimeout & Press & { at?: Point }): Promise<void>;
  /** A press at a page point in viewport CSS px, with no control named: the last fallback (a canvas board). */
  clickAt(page: Page, at: Point, o?: Press): Promise<void>;
  /** A control: replace what it holds with `text`. A page: type at the caret. */
  /** Null: no keys were paced (instant hands, or a long text pasted). */
  type(target: KeyTarget, text: string, o: ActTimeout & { speed?: number }): Promise<Typed | null>;
  press(target: KeyTarget, key: string, o: ActTimeout): Promise<void>;
  /** The pointer onto the control, and it stays there. */
  hover(target: Locator, o: ActTimeout): Promise<void>;
  /** A control: replace what it holds with `text` in one go, as autofill does. A dropdown: choose the option. */
  paste(target: Locator, text: string, o: ActTimeout): Promise<void>;
  /** Press at `from`, carry to `to`, let go: points inside the control from its top-left (a slider, a captcha piece). */
  drag(target: Locator, from: Point, to: Point, o: ActTimeout): Promise<void>;
  /**
   * Press a slider's handle and carry it `by` px right, as a thumb does (`slidePath`): a quick
   * start, a long ease out, a little past and back, the y never still. Unpaced: 0.8–2 s.
   */
  slide(handle: Locator, by: number, o: ActTimeout): Promise<void>;
  /**
   * Move the page down by about `dy` px (up when negative): a feed read, flick by flick or
   * swipe by swipe. `over`: the pane to scroll (a dialog's list), the pointer onto it first.
   */
  scroll(page: Page, dy: number, o?: WheelWay): Promise<void>;
}

/** `fn` with `mods` held, released in reverse even when it throws. */
async function chord(page: Page, mods: Modifier[] | undefined, fn: () => Promise<void>) {
  const held: Modifier[] = [];
  try {
    for (const m of mods ?? []) {
      await page.keyboard.down(m);
      held.push(m);
    }
    await fn();
  } finally {
    for (const m of held.reverse()) await page.keyboard.up(m).catch(() => undefined);
  }
}
/** Playwright's click options for a press. */
const pressOpts = (p: Press) => ({
  ...(p.count && p.count > 1 ? { clickCount: p.count } : {}),
  ...(p.button ? { button: p.button } : {}),
  ...(p.modifiers?.length ? { modifiers: p.modifiers } : {}),
});
/** A wheel that is not a plain read: sideways, at a point, or with keys held (a zoom). */
const plainWheel = (o?: WheelWay) => !o?.dx && !o?.at && !o?.modifiers?.length;

/** A control's box on the page, or a clear error: a drag needs real coordinates. */
async function boxOf(target: Locator, o: ActTimeout) {
  await target.scrollIntoViewIfNeeded(o).catch(() => undefined);
  const box = await target.boundingBox(o);
  if (!box) throw new Error("drag: the control has no box on screen");
  return box;
}

/** Plain Playwright: no pauses, no pointer path. */
export const instantHands: Hands = {
  think: async () => {},
  click: async (target, { at, count, button, modifiers, ...o }) =>
    (at ? target : await pressable(target, o)).click({
      ...o,
      ...pressOpts({ count, button, modifiers }),
      ...(at ? { position: at } : {}),
    }),
  clickAt: (page, at, p = {}) =>
    chord(page, p.modifiers, () =>
      page.mouse.click(at.x, at.y, {
        ...(p.count && p.count > 1 ? { clickCount: p.count } : {}),
        ...(p.button ? { button: p.button } : {}),
      }),
    ),
  type: async (target, text, o) => {
    await (isPage(target) ? target.keyboard.type(text) : target.fill(text, o));
    return null;
  },
  press: (target, key, o) => (isPage(target) ? target.keyboard.press(key) : target.press(key, o)),
  hover: (target, o) => target.hover(o),
  paste: async (target, text, o) => {
    if (!(await chosen(target, text, o, (l) => l.click(o)))) await target.fill(text, o);
  },
  async drag(target, from, to, o) {
    const { mouse } = target.page();
    const box = await boxOf(target, o);
    await mouse.move(box.x + from.x, box.y + from.y);
    await mouse.down();
    await mouse.move(box.x + to.x, box.y + to.y, { steps: 12 });
    await mouse.up();
  },
  async slide(handle, by, o) {
    const { mouse } = handle.page();
    const box = await boxOf(handle, o);
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await mouse.move(at.x, at.y);
    await mouse.down();
    await mouse.move(at.x + by, at.y, { steps: 20 });
    await mouse.up();
  },
  async scroll(page, dy, o) {
    if (o?.at) await page.mouse.move(o.at.x, o.at.y);
    else if (o?.over) await o.over.hover();
    await chord(page, o?.modifiers, () => page.mouse.wheel(o?.dx ?? 0, dy));
  },
};

/** Where each page's pointer is: Playwright's mouse has no getter. Dies with the page. */
const pointers = new WeakMap<Page, Point>();

/** The page's size: the emulated viewport, or a real window's (headed Chrome is not emulated). */
async function viewOf(page: Page): Promise<{ width: number; height: number } | null> {
  return page.viewportSize() ?? (await pageCall(page, "hands.view").catch(() => null));
}

async function pointerOf(page: Page, random: Random): Promise<Point> {
  const known = pointers.get(page);
  if (known) return known;
  // A fresh page: the hand is somewhere over it, not at the corner.
  const view = (await viewOf(page)) ?? { width: 1280, height: 800 };
  const start = { x: view.width * (0.3 + random() * 0.4), y: view.height * (0.3 + random() * 0.4) };
  pointers.set(page, start);
  return start;
}

/** A dot that follows the pointer; for watching a headed run. Once per page, again after each load. */
const shown = new WeakSet<Page>();
async function showOn(page: Page) {
  if (shown.has(page)) return;
  shown.add(page);
  // runs in the open document too: no second call (its flag is per world: two dots)
  await pageInit(page, "hands.pointerDot").catch(() => undefined);
}

async function play(
  page: Page,
  steps: { x: number; y: number; after: number }[],
  pace: Pace,
  log: HandsLog,
) {
  if (pace.showPointer) await showOn(page);
  for (const step of steps) {
    await page.mouse.move(step.x, step.y);
    pointers.set(page, { x: step.x, y: step.y });
    log(page, { kind: "move", t: Date.now(), x: step.x, y: step.y });
    if (step.after) await page.waitForTimeout(step.after);
  }
}

/** Rest the hand on the mouse where it is, for a draw from `range`. */
async function rest(
  page: Page,
  range: [number, number],
  pace: Pace,
  random: Random,
  log: HandsLog,
) {
  const at = await pointerOf(page, random);
  await play(page, restAt(at, drawMs(range, random), pace.mouse, random), pace, log);
}

async function glide(
  page: Page,
  to: Point,
  size: number,
  pace: Pace,
  random: Random,
  log: HandsLog,
) {
  const path = mousePath(await pointerOf(page, random), to, size, pace.mouse, random);
  await play(page, path, pace, log);
  pointers.set(page, to);
}

interface WheelOptions {
  device: ScrollDevice;
  reading: boolean;
  over?: Locator | undefined;
}

/**
 * The wheel or the trackpad, burst by burst. The pointer first goes where the move should
 * land: onto `over`, else over the page itself when it rests on a pane that scrolls on its own
 * (a sidebar, a dialog, an iframe), which would take the wheel instead.
 */
async function wheel(
  page: Page,
  dy: number,
  pace: Pace,
  random: Random,
  log: HandsLog,
  o: WheelOptions,
) {
  if (pace.showPointer) await showOn(page);
  const box = o.over ? await o.over.boundingBox().catch(() => null) : null;
  const at = await pointerOf(page, random);
  if (box)
    await glide(page, aimPoint(box, random), Math.min(box.width, box.height), pace, random, log);
  else if (await scrollsPage(page, at)) await page.mouse.move(at.x, at.y);
  else {
    const view = (await viewOf(page)) ?? { width: 1280, height: 800 };
    const spot = {
      x: view.width * (0.3 + random() * 0.4),
      y: view.height * (0.35 + random() * 0.3),
    };
    await glide(page, spot, 160, pace, random, log);
  }
  for (const step of scrollPlan(dy, pace.scroll, random, o)) {
    await page.mouse.wheel(step.dx ?? 0, step.dy);
    log(page, { kind: "scroll", t: Date.now(), dy: step.dy, ...(step.dx ? { dx: step.dx } : {}) });
    await page.waitForTimeout(step.after);
  }
}

/** True when a wheel at `at` scrolls the page: no pane or frame under it that scrolls itself. */
async function scrollsPage(page: Page, at: Point): Promise<boolean> {
  try {
    return await pageCall(page, "hands.scrollsPage", at);
  } catch {
    return true;
  }
}

/**
 * Wheel a control into view, as a hand would, when it is off screen: the
 * pointer over the page, a few flicks toward it until it sits in the
 * middle band. Too far, or a box that will not settle: the caller's plain
 * scroll finishes it.
 */
async function wheelTo(
  target: Locator,
  o: ActTimeout,
  pace: Pace,
  random: Random,
  log: HandsLog,
  device: ScrollDevice,
) {
  const page = target.page();
  const view = await viewOf(page);
  const box = await target.boundingBox(o).catch(() => null);
  if (!view || !box) return;
  const inView = box.y >= 0 && box.y + box.height <= view.height;
  if (inView) return;
  // Aim it somewhere between a third and a half of the way down.
  const dy = box.y - view.height * (0.33 + random() * 0.17);
  if (Math.abs(dy) > pace.scroll.most) return;
  await wheel(page, dy, pace, random, log, { device, reading: false });
}

export function handsFor(
  base: Pace | null,
  random: Random = Math.random,
  log: HandsLog = unlogged,
  hidden: (text: string) => boolean = () => false,
): Hands {
  if (!base) return instantHands;
  const key = (page: Page, k: string) => log(page, { kind: "key", t: Date.now(), key: k });
  // one device a session: a person does not switch between a mouse and a trackpad mid-read
  const device: ScrollDevice = chance(base.scroll.trackpad, random) ? "trackpad" : "wheel";
  // read per act: the hub can change a run's speed mid-run (WA-1503)
  const byK = new Map<number, Pace>();
  const paceAt = (page: Page): Pace => {
    const k = paceOf(page);
    const had = byK.get(k);
    if (had) return had;
    const p = paced(base, k);
    byK.set(k, p);
    return p;
  };

  /**
   * A point a person could press: one the control itself shows, not a badge over it (the
   * "Search by Algolia" logo inside a search box). A few draws, then the middle, then the first.
   */
  const openAim = async (target: Locator, box: Box): Promise<Point> => {
    const first = aimPoint(box, random);
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const tries = [first, ...Array.from({ length: 7 }, () => aimPoint(box, random)), middle];
    for (const p of tries) if (await hits(target, box, p)) return p;
    return first;
  };

  /** Wheel to the control, glide onto it, rest: null when it has no box (no pointer path). */
  const pointAt = async (target: Locator, o: ActTimeout, at?: Point) => {
    const page = target.page();
    const pace = paceAt(page);
    await wheelTo(target, o, pace, random, log, device).catch(() => undefined);
    const box = await target
      .scrollIntoViewIfNeeded(o)
      .then(() => target.boundingBox(o))
      .catch(() => null);
    if (!box) return null;
    const aim = at ? { x: box.x + at.x, y: box.y + at.y } : await openAim(target, box);
    await glide(page, aim, Math.min(box.width, box.height), pace, random, log).catch(
      () => undefined,
    );
    await rest(page, pace.mouse.hover, pace, random, log).catch(() => undefined);
    const { x, y, width: w, height: h } = box;
    log(page, { kind: "focus", t: Date.now(), box: { x, y, w, h } });
    return { box, aim };
  };

  const click = async (
    asked: Locator,
    { at, count, button, modifiers, ...o }: ActTimeout & Press & { at?: Point },
  ) => {
    const how = pressOpts({ count, button, modifiers });
    const target = at ? asked : await pressable(asked, o);
    const pointed = await pointAt(target, o, at);
    if (!pointed) return target.click({ ...o, ...how, ...(at ? { position: at } : {}) });
    const { box, aim } = pointed;
    const page = target.page();
    const pace = paceAt(page);
    // Playwright's click at that spot: it checks the control is still there and uncovered,
    // finds the pointer already on it, and holds the button for `delay`.
    const delay = drawMs(pace.mouse.hold, random);
    const force = !at && (await onLabel(target, box, aim));
    const position = { x: aim.x - box.x, y: aim.y - box.y };
    await target.click({ ...o, ...how, position, delay, ...(force ? { force } : {}) });
    // The button came up as the click returned, `delay` after it went down.
    const up = Date.now();
    log(page, { kind: "down", t: up - delay, ...aim });
    log(page, { kind: "up", t: up, ...aim });
  };

  return {
    async think(page) {
      const pace = paceAt(page);
      const ms = drawMs(pace.think, random);
      const view = chance(pace.drift, random) ? await viewOf(page) : null;
      if (view) {
        const start = Date.now();
        // The wander fits the pause: it ends where the reading does.
        let spent = 0;
        const path = wanderPath(await pointerOf(page, random), view, pace.mouse, random).filter(
          (step) => {
            spent += step.after;
            return spent <= ms;
          },
        );
        await play(page, path, pace, log).catch(() => undefined);
        const left = ms - (Date.now() - start);
        if (left > 0) await page.waitForTimeout(left);
        return;
      }
      await page.waitForTimeout(ms);
    },
    click,
    async clickAt(page, at, p = {}) {
      const pace = paceAt(page);
      // no control to size the path by: a small target's
      await glide(page, at, 24, pace, random, log).catch(() => undefined);
      await rest(page, pace.mouse.hover, pace, random, log).catch(() => undefined);
      const delay = drawMs(pace.mouse.hold, random);
      await chord(page, p.modifiers, () =>
        page.mouse.click(at.x, at.y, {
          delay,
          ...(p.count && p.count > 1 ? { clickCount: p.count } : {}),
          ...(p.button ? { button: p.button } : {}),
        }),
      );
      const up = Date.now();
      log(page, { kind: "down", t: up - delay, ...at });
      log(page, { kind: "up", t: up, ...at });
    },
    async hover(target, o) {
      const pointed = await pointAt(target, o);
      // Playwright's hover at that spot: it checks the control is there; the pointer already is.
      if (pointed)
        await target.hover({
          ...o,
          position: { x: pointed.aim.x - pointed.box.x, y: pointed.aim.y - pointed.box.y },
        });
      else await target.hover(o);
    },
    async drag(target, from, to, o) {
      const page = target.page();
      const pace = paceAt(page);
      const box = await boxOf(target, o);
      const size = Math.min(box.width, box.height);
      const start = { x: box.x + from.x, y: box.y + from.y };
      const end = { x: box.x + to.x, y: box.y + to.y };
      await glide(page, start, size, pace, random, log);
      await rest(page, pace.mouse.hover, pace, random, log);
      await page.mouse.down();
      log(page, { kind: "down", t: Date.now(), ...start });
      await rest(page, pace.mouse.hold, pace, random, log);
      await glide(page, end, size, pace, random, log);
      await rest(page, pace.mouse.hover, pace, random, log);
      await page.mouse.up();
      log(page, { kind: "up", t: Date.now(), ...end });
    },
    async slide(handle, by, o) {
      const page = handle.page();
      const pace = paceAt(page);
      const box = await boxOf(handle, o);
      // pressed off centre, inside the handle, never the same pixel twice
      const start = aimPoint(box, random);
      await glide(page, start, Math.min(box.width, box.height), pace, random, log);
      await rest(page, pace.mouse.hover, pace, random, log);
      await page.mouse.down();
      log(page, { kind: "down", t: Date.now(), ...start });
      await rest(page, pace.mouse.hold, pace, random, log);
      const path = slidePath(pointers.get(page) ?? start, by, random);
      await play(page, path, pace, log);
      await page.mouse.up();
      const end = path.at(-1) ?? start;
      log(page, { kind: "up", t: Date.now(), x: end.x, y: end.y });
    },
    async scroll(page, dy, so) {
      const pace = paceAt(page);
      if (plainWheel(so))
        return wheel(page, dy, pace, random, log, { device, reading: true, over: so?.over });
      // sideways, at a point or a zoom: notch by notch with the keys held, no reading pauses
      if (so?.at) {
        await glide(page, so.at, 24, pace, random, log).catch(() => undefined);
        await rest(page, pace.mouse.hover, pace, random, log).catch(() => undefined);
      } else if (so?.over) await so.over.hover();
      const dx = so?.dx ?? 0;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 120));
      await chord(page, so?.modifiers, async () => {
        for (let i = 0; i < n; i++) {
          await page.mouse.wheel(dx / n, dy / n);
          log(page, { kind: "scroll", t: Date.now(), dy: dy / n, ...(dx ? { dx: dx / n } : {}) });
          if (i < n - 1) await page.waitForTimeout(drawMs([40, 90], random));
        }
      });
    },
    async type(target, text, o) {
      const page = isPage(target) ? target : target.page();
      const pace = paceAt(page);
      // a secret lands in the field found or nowhere (WA-1349)
      let el: ElementHandle | null = null;
      if (!isPage(target)) {
        el = hidden(text) ? await target.elementHandle({ timeout: o.timeout }) : null;
        const was = el ? await fieldPrint(el) : "";
        await click(target, o);
        // A click on a wrapper or an overlay leaves focus elsewhere and the keys would
        // go nowhere: put focus on the control, as a person's second click would.
        if (!(await hasFocus(target))) await target.focus(o);
        if (el) {
          await sameField(target, el, was);
          if (!(await hasFocus(target)))
            throw new FieldSwapped("focus left the field before the first key");
        }
        await target.fill("", o);
      }
      if ([...text].length > pace.typing.pasteOver) {
        await page.waitForTimeout(drawMs(pace.think, random));
        await (isPage(target) ? target.keyboard.insertText(text) : (el ?? target).fill(text, o));
        return null;
      }
      // The click focused the control: keys go to the page's keyboard from here, not
      // through the locator, which re-checks and re-focuses the control on every key.
      const hide = hidden(text);
      const style = o.speed && o.speed !== 1 ? brisk(pace, o.speed).typing : pace.typing;
      const plan = typingPlan(text, style, random);
      const began = Date.now();
      for (const k of plan) {
        key(page, hide && k.ch !== BACKSPACE ? HIDDEN_KEY : k.ch);
        // `delay` is how long the key is held: down, wait, up.
        if (k.ch === BACKSPACE) await page.keyboard.press(BACKSPACE, { delay: k.hold });
        else await page.keyboard.type(k.ch, { delay: k.hold });
        if (k.after) await page.waitForTimeout(k.after);
      }
      // Keys that landed nowhere leave the field empty: a person would see it and fill it.
      const ms = Date.now() - began;
      if (!isPage(target) && text && (await fieldValue(target)) === "")
        await (el ?? target).fill(text, o);
      return {
        keys: plan.length,
        plannedMs: Math.round(plan.reduce((n, k) => n + k.hold + (k.after ?? 0), 0)),
        ms,
      };
    },
    async paste(target, text, o) {
      const pace = paceAt(target.page());
      if (await chosen(target, text, o, (l) => click(l, o))) return;
      await target.waitFor({ state: "visible", timeout: o.timeout });
      // The field as found: the value lands in this element or nowhere (WA-1349).
      const el = await target.elementHandle({ timeout: o.timeout });
      const was = await fieldPrint(el);
      // Covered (a parent's label over a card iframe): focus it, as autofill does.
      await click(target, { timeout: Math.min(o.timeout, COVERED_MS) }).catch(async (err) => {
        if (!/Timeout/.test(String(err))) throw err;
        await target.focus(o);
      });
      await rest(target.page(), pace.mouse.hover, pace, random, log).catch(() => undefined);
      await sameField(target, el, was);
      // A code split one box per character (Microsoft's six digit boxes): a fill lands
      // it all in the first box. Keys, as a person types them, move the widget along.
      if ([...text].length > 1 && (await boxWidth(target)) === 1) {
        await el.fill("", o);
        // keys go to the focus: it must be this box when the first one lands
        if (!(await hasFocus(target)))
          throw new FieldSwapped("focus left the field before the first key");
        const hide = hidden(text);
        for (const ch of text) {
          key(target.page(), hide ? HIDDEN_KEY : ch);
          await target.page().keyboard.type(ch, { delay: drawMs(pace.typing.hold, random) });
        }
        return;
      }
      await el.fill(text, o);
    },
    press: (target, k, o) => {
      const delay = drawMs(paceAt(isPage(target) ? target : target.page()).typing.hold, random);
      key(isPage(target) ? target : target.page(), k);
      return isPage(target)
        ? target.keyboard.press(k, { delay })
        : target.press(k, { ...o, delay });
    },
  };
}

/**
 * Whether a press at `p` (page px, as `box` is) lands on the control or inside it. In the
 * control's own frame: the box and its client rect differ by the frame's offset.
 */
const hits = (target: Locator, box: Box, p: Point): Promise<boolean> =>
  pageCall(target, "hands.hits", { box: { x: box.x, y: box.y }, p }).catch(() => true);

/** The spot is covered by the field's own label only: Playwright calls that covered, a person does not. */
const onLabel = async (target: Locator, box: Box, p: Point): Promise<boolean> =>
  !(await hits(target, box, p)) &&
  (await pageCall(target, "hands.onLabel", { box: { x: box.x, y: box.y }, p }).catch(() => false));

/** The page changed a field between finding it and typing into it: nothing was typed. */
export class FieldSwapped extends Error {
  constructor(why: string) {
    super(`refused: ${why}; nothing typed. Look again, then retry`);
    this.name = "FieldSwapped";
  }
}

/**
 * What a page would change to send a value elsewhere: tag, name, id, autocomplete, form.
 * Not `type`: some login fields turn text to password on focus.
 */
const fieldPrint = (el: ElementHandle) => pageCall(el, "hands.fieldPrint");

/** Still the element found, attached, unchanged, and still the one the hints find. */
async function sameField(target: Locator, el: ElementHandle, was: string): Promise<void> {
  const now = await fieldPrint(el).catch(() => null);
  if (now === null) throw new FieldSwapped("the field left the page");
  if (now !== was) throw new FieldSwapped("the field changed its name, id or form");
  const found = await pageCall(target, "hands.same", el, { timeout: 2_000 }).catch(() => false);
  if (!found) throw new FieldSwapped("the hints now find another element");
}

/** Whether the control (or something inside it) has focus; unknown counts as yes. */
// shadow roots too: document.activeElement is only the host (Reddit's login, 12-02)
const hasFocus = (target: Locator): Promise<boolean> =>
  pageCall(target, "hands.hasFocus").catch(() => true);

/**
 * How many characters the field holds: its maxlength, else 1 for a box in a row of
 * code boxes (`codeEntry-0`, `otp-1`, "digit 1"); null when it is an ordinary field.
 */
/** A dropdown: a native select, or a control that opens a list. Null: a field that takes keys. */
async function dropdownKind(target: Locator, o: ActTimeout): Promise<"select" | "list" | null> {
  return pageCall(target, "hands.dropdownKind", undefined, o).catch(() => null);
}

/**
 * The control a hand can press: the target, or, when it has no size (Discord's
 * date pickers put role=combobox on a 0x0 div), its nearest ancestor that has one.
 */
export async function pressable(target: Locator, o: ActTimeout): Promise<Locator> {
  const up = await pageCall(target, "hands.sizedAncestor", undefined, o)
    // Not there in time: that is the act's own error, not a second wait.
    .catch((err: unknown) => {
      if (/Timeout/.test(String(err))) throw err;
      return 0;
    });
  return up ? target.locator(`xpath=ancestor::*[${up}]`) : target;
}

/** The open list's option by its whole name, by role. */
const optionNamed = (page: Page, text: string): Locator =>
  page
    .getByRole("option", { name: text, exact: true })
    .or(page.getByRole("menuitem", { name: text, exact: true }))
    .or(page.getByRole("menuitemradio", { name: text, exact: true }))
    .locator("visible=true")
    .first();

const seen = (l: Locator, timeout: number): Promise<boolean> =>
  l
    .waitFor({ state: "visible", timeout })
    .then(() => true)
    .catch(() => false);

/**
 * A long list renders only the rows in view (Discord's years): wheel over it,
 * down then back up, until the option shows or the list stops moving.
 */
async function wheelToOption(page: Page, option: Locator): Promise<boolean> {
  const list = page.getByRole("listbox").locator("visible=true").first();
  const box = await list.boundingBox({ timeout: 1_000 }).catch(() => null);
  if (!box) return false;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const rows = () => list.innerText({ timeout: 1_000 }).catch(() => "");
  for (const dy of [box.height * 0.8, -box.height * 0.8]) {
    let last = await rows();
    for (let step = 0, still = 0; step < 60 && still < 2; step++) {
      await page.mouse.wheel(0, dy);
      if (await seen(option, 150)) return true;
      const now = await rows();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  }
  return false;
}

/** A month or day as a native select spells it: `03` is `3` where no option is `03` (Etsy's card expiry). */
async function asListed(target: Locator, text: string): Promise<string> {
  if (!/^0[1-9]$/.test(text)) return text;
  const bare = text.slice(1);
  const words = (await target.locator("option").allTextContents()).map((t) => t.trim());
  const lists = async (v: string) =>
    words.includes(v) || (await target.locator(`option[value="${v}"]`).count()) > 0;
  return !(await lists(text)) && (await lists(bare)) ? bare : text;
}

/**
 * Choose `text` from a dropdown: a native select by value, any other by
 * opening it and pressing the option. The option by role, else scrolled into
 * a long list, else the first visible element whose whole text is it (a list
 * of plain divs: Azure's card expiry, Dynadot).
 */
export async function pickOption(
  target: Locator,
  text: string,
  o: ActTimeout,
  tap: (l: Locator) => Promise<void>,
  kind: "select" | "list" | null = null,
): Promise<void> {
  if ((kind ?? (await dropdownKind(target, o))) === "select") {
    await target.selectOption(await asListed(target, text), o);
    return;
  }
  await tap(await pressable(target, o));
  const page = target.page();
  const option = optionNamed(page, text);
  if ((await seen(option, 2_000)) || (await wheelToOption(page, option))) return tap(option);
  await tap(page.getByText(text, { exact: true }).locator("visible=true").first());
}

/**
 * `pickOption` for a custom list whose spelling is unknown (a month as April, 4, Apr): opens it once,
 * then looks for every form. A press per form would toggle a list that ignores Escape (t4wotc, 12-17).
 * By plain text it takes only what the press brought up, never a stray "7" on the page. False: none fits.
 */
export async function pickForm(
  target: Locator,
  forms: readonly string[],
  o: ActTimeout,
  tap: (l: Locator) => Promise<void>,
): Promise<boolean> {
  const page = target.page();
  const press = await pressable(target, o);
  const byText = (f: string) => page.getByText(f, { exact: true }).locator("visible=true");
  const counts = () => Promise.all(forms.map((f) => byText(f).count()));
  let before = await counts();
  for (let open = 0; open < 2; open++) {
    await tap(press);
    let shut = false;
    for (const end = Date.now() + 2_000; Date.now() < end && !shut; ) {
      for (const f of forms) {
        const option = optionNamed(page, f);
        if (!(await option.isVisible())) continue;
        await tap(option);
        return true;
      }
      const now = await counts();
      const i = now.findIndex((n, j) => n > 0 && before[j] === 0);
      if (i >= 0) {
        await tap(byText(forms[i] as string).first());
        return true;
      }
      // fewer than before: the list was open and the press shut it
      shut = now.some((n, j) => n < (before[j] as number));
      if (shut) before = now;
      else await page.waitForTimeout(100);
    }
    if (shut) continue;
    for (const f of forms) {
      const option = optionNamed(page, f);
      if (!(await wheelToOption(page, option))) continue;
      await tap(option);
      return true;
    }
    return false;
  }
  return false;
}

/** A dropdown takes a value by its option, not by keys. True when it was one. */
async function chosen(
  target: Locator,
  text: string,
  o: ActTimeout,
  tap: (l: Locator) => Promise<void>,
): Promise<boolean> {
  const kind = await dropdownKind(target, o);
  if (kind) await pickOption(target, text, o, tap, kind);
  return kind !== null;
}

const boxWidth = (target: Locator): Promise<number | null> =>
  pageCall(target, "hands.boxWidth").catch(() => null);

/** A field's value; null for anything that is not a field (a rich editor keeps its own). */
const fieldValue = (target: Locator): Promise<string | null> =>
  target.inputValue({ timeout: 1_000 }).catch(() => null);
