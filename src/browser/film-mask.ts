/**
 * The film mask (WA-1485): boxes over listed values (a phone, an email, a street address) in a
 * film's frames only. A sampler reads each frame in an isolated world; the encode draws the
 * boxes. The page never sees a script or a style of ours. Fails closed: a frame it cannot read
 * is boxed whole. Design: designs/2026-10-24-film.md §Film mask.
 */
import type { CDPSession, ElementHandle, Frame, Page } from "playwright";
import { pageCdp } from "./page-cdp.js";

export interface MaskTerms {
  /** Lower case, one space: matched inside a value or a text. */
  text: string[];
  /** A phone's digits, with and without its country code. */
  digits: string[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One element in a sample: page CSS px, unclipped. `hit`: it holds a listed value now. */
export interface MaskEl extends Box {
  id: string;
  hit: boolean;
  /** Where its frame shows on the page then; none: the whole video. */
  clip?: Box;
  /** Its frame's key in `MaskSample.frames`. */
  frame?: string;
}

/** A frame in a sample: page px of its document's origin (its box less its scroll), and its box. */
export interface MaskFrame {
  x: number;
  y: number;
  clip: Box;
}

export interface MaskSample {
  t: number;
  els: MaskEl[];
  /** Frames it could not read: boxed whole. */
  gaps: Box[];
  /** Frames it read, by key. */
  frames?: Record<string, MaskFrame>;
  /** The main frame's CSS view then; its boxes fit only a video frame of this view. */
  view?: [number, number];
}

/** What the pane JSON says of its mask; careers refuses a pane with none. */
export interface MaskRecord {
  values: number;
  boxes: number;
  samples: number;
  /** Elements boxed for their life. */
  flagged: number;
  /** Samples with a frame it could not read. */
  gaps: number;
}

/** A box on the video, in px, on from t0 to t1 (s). */
export interface MaskSegment extends Box {
  t0: number;
  t1: number;
}

const PHONE = /^[\d\s().+\-/]+$/;

/** The listed values as terms; an empty value is dropped. */
export function maskTerms(values: readonly string[]): MaskTerms {
  const text = new Set<string>();
  const digits = new Set<string>();
  for (const raw of values) {
    const v = raw.toLowerCase().replace(/\s+/g, " ").trim();
    if (!v) continue;
    const d = v.replace(/\D/g, "");
    if (PHONE.test(v) && d.length >= 7) {
      digits.add(d);
      // national: no country code
      if (d.length > 10) digits.add(d.slice(-10));
      continue;
    }
    text.add(v);
    // a street address: its house number and street name ("123 main"), whatever the suffix
    const street = /^(\d+[a-z]?)\s+((?:[a-z]{1,2}\.?\s+)?[a-z0-9'-]{3,})/.exec(v);
    if (street && street[0] !== v) text.add(`${street[1]} ${street[2]}`);
  }
  return { text: [...text], digits: [...digits] };
}

/**
 * Whether a text holds a term: case and spaces ignored; a phone by its digits, punctuation between
 * them ignored, a 7+ digit run that ends a listed phone too. One source: Node and the page share it.
 */
const HIT_BODY = `
  if (!s) return false;
  var n = String(s).toLowerCase().replace(/\\s+/g, " ");
  for (var i = 0; i < terms.text.length; i++) if (n.indexOf(terms.text[i]) >= 0) return true;
  if (!terms.digits.length) return false;
  var runs = String(s).replace(/(\\d)[\\s().+\\-\\/]+(?=\\d)/g, "$1").match(/\\d+/g) || [];
  for (var j = 0; j < terms.digits.length; j++) {
    var d = terms.digits[j];
    for (var k = 0; k < runs.length; k++) {
      var r = runs[k];
      if (r.indexOf(d) >= 0 || (r.length >= 7 && d.slice(-r.length) === r)) return true;
    }
  }
  return false;
`;

export const maskHit = new Function("s", "terms", HIT_BODY) as (
  s: string,
  terms: MaskTerms,
) => boolean;

/**
 * Run in a frame's isolated world: fields that hold a value, and the smallest elements whose text
 * holds a term. Ids last an element's life (a WeakMap in the world). Frame CSS px.
 */
const scanSource = (terms: MaskTerms) => `(() => {
  var terms = ${JSON.stringify(terms)};
  var hit = function (s) { ${HIT_BODY} };
  var g = globalThis;
  var st = g.__abwMask || (g.__abwMask = { ids: new WeakMap(), n: 0, doc: Math.random().toString(36).slice(2, 8) });
  var idOf = function (e) { var i = st.ids.get(e); if (!i) { i = st.doc + "-" + ++st.n; st.ids.set(e, i); } return i; };
  var vw = innerWidth, vh = innerHeight, els = [];
  var add = function (e, h, r) {
    // up to a view outside: a field that scrolls in between two samples is boxed on its way
    if (!(r.width > 0 && r.height > 0) || r.right < -vw || r.bottom < -vh || r.left > 2 * vw || r.top > 2 * vh) return;
    els.push({ id: idOf(e), hit: h, x: r.left, y: r.top, w: r.width, h: r.height });
  };
  var roots = [document];
  for (var i = 0; i < roots.length; i++) {
    var all = roots[i].querySelectorAll("*");
    for (var j = 0; j < all.length; j++) if (all[j].shadowRoot) roots.push(all[j].shadowRoot);
  }
  for (var a = 0; a < roots.length; a++) {
    var fields = roots[a].querySelectorAll("input, textarea, select");
    for (var b = 0; b < fields.length; b++) {
      var f = fields[b];
      if (f.type === "hidden") continue;
      var v = f.tagName === "SELECT" ? (f.selectedOptions[0] ? f.selectedOptions[0].text : "") : f.value;
      if (v) add(f, hit(v), f.getBoundingClientRect());
    }
  }
  // the focused field even while empty: its first keys may land between two samples, as it moves
  var ae = document.activeElement;
  while (ae && ae.shadowRoot && ae.shadowRoot.activeElement) ae = ae.shadowRoot.activeElement;
  if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable) && !ae.value && !ae.textContent) add(ae, false, ae.getBoundingClientRect());
  var visit = function (e) {
    if (!hit(e.textContent)) return false;
    var inner = false;
    for (var c = 0; c < e.children.length; c++) if (visit(e.children[c])) inner = true;
    if (!inner) { var rg = document.createRange(); rg.selectNodeContents(e); add(e, true, rg.getBoundingClientRect()); }
    return true;
  };
  if (document.body) visit(document.body);
  for (var s = 1; s < roots.length; s++) for (var t = 0; t < roots[s].children.length; t++) visit(roots[s].children[t]);
  return { vw: vw, vh: vh, sx: scrollX, sy: scrollY, els: els };
})()`;

const WORLD = "autobrowse-film-mask";
/** A sample each this many ms; the next starts when the last ends. */
export const MASK_EVERY_MS = 100;

interface Scan {
  vw: number;
  vh: number;
  sx: number;
  sy: number;
  els: MaskEl[];
}

interface FrameTree {
  frame: { id: string; url: string; name?: string };
  childFrames?: FrameTree[];
}

/**
 * Sample a page's frames until stopped. Throws when it cannot start: the caller films nothing.
 */
export async function startMaskSampler(
  page: Page,
  terms: MaskTerms,
  fallback: { width: number; height: number },
  everyMs = MASK_EVERY_MS,
): Promise<{ stop(): Promise<MaskSample[]> }> {
  const context = page.context();
  const main = await pageCdp(page);
  const expression = scanSource(terms);
  const own = new Map<Frame, CDPSession | null>();
  const frameKeys = new WeakMap<Frame, string>();
  let frameN = 0;
  const owners = new Map<Frame, ElementHandle | null>();
  const worlds = new Map<string, number>();
  const keyOf = new Map<CDPSession, string>([[main, "main"]]);
  const samples: MaskSample[] = [];
  let view = { w: fallback.width, h: fallback.height };

  const sessionOf = async (f: Frame): Promise<CDPSession | null> => {
    if (f === page.mainFrame()) return main;
    if (!own.has(f)) {
      // an OOPIF has its own session; an in-process frame has none
      const s = await context.newCDPSession(f).catch(() => null);
      if (s) keyOf.set(s, `oopif-${keyOf.size}`);
      own.set(f, s);
    }
    return own.get(f) ?? null;
  };
  const read = async (s: CDPSession, frameId: string): Promise<Scan | null> => {
    const key = `${keyOf.get(s)}|${frameId}`;
    for (let i = 0; i < 2; i++) {
      let ctx = worlds.get(key);
      if (ctx === undefined) {
        const w = (await s
          .send("Page.createIsolatedWorld", { frameId, worldName: WORLD })
          .catch(() => null)) as { executionContextId: number } | null;
        if (!w) return null;
        ctx = w.executionContextId;
        worlds.set(key, ctx);
      }
      const r = (await s
        .send("Runtime.evaluate", { contextId: ctx, expression, returnByValue: true })
        .catch(() => null)) as { result?: { value?: Scan }; exceptionDetails?: unknown } | null;
      if (r?.result?.value && !r.exceptionDetails) return r.result.value;
      // a new document took the world with it
      worlds.delete(key);
    }
    return null;
  };

  const sample = async (): Promise<MaskSample> => {
    const t = Date.now();
    const trees = new Map<CDPSession, FrameTree>();
    const treeOf = async (s: CDPSession) => {
      let tr = trees.get(s);
      if (!tr) {
        tr = ((await s.send("Page.getFrameTree")) as { frameTree: FrameTree }).frameTree;
        trees.set(s, tr);
      }
      return tr;
    };
    const find = (n: FrameTree, id: string): FrameTree | null =>
      n.frame.id === id
        ? n
        : (n.childFrames ?? []).reduce<FrameTree | null>((a, c) => a ?? find(c, id), null);
    const ids = new Map<Frame, { s: CDPSession; id: string } | null>();
    // a frame's CDP session and id: its own session's root, or matched under its parent
    const where = async (f: Frame): Promise<{ s: CDPSession; id: string } | null> => {
      if (ids.has(f)) return ids.get(f) ?? null;
      let got: { s: CDPSession; id: string } | null = null;
      const s = await sessionOf(f);
      const parent = f.parentFrame();
      if (s) got = { s, id: (await treeOf(s)).frame.id };
      else if (parent) {
        const p = await where(parent);
        const node = p ? find(await treeOf(p.s), p.id) : null;
        const same = (u: string) => u === f.url();
        const kids = (node?.childFrames ?? []).filter((c) => same(c.frame.url));
        const sibs = [];
        for (const c of parent.childFrames())
          if (same(c.url()) && !(await sessionOf(c))) sibs.push(c);
        const kid = kids[sibs.indexOf(f)];
        if (p && kid) got = { s: p.s, id: kid.frame.id };
      }
      ids.set(f, got);
      return got;
    };
    const els: MaskEl[] = [];
    const gaps: Box[] = [];
    const frames: Record<string, MaskFrame> = {};
    for (const f of page.frames()) {
      if (f.isDetached()) continue;
      const isMain = f === page.mainFrame();
      let off = { x: 0, y: 0, w: view.w, h: view.h };
      if (!isMain) {
        if (!owners.has(f)) owners.set(f, await f.frameElement().catch(() => null));
        const b = await owners
          .get(f)
          ?.boundingBox()
          .catch(() => null);
        // no box: the frame shows nowhere
        if (!b || b.width <= 0 || b.height <= 0) continue;
        off = { x: b.x, y: b.y, w: b.width, h: b.height };
      }
      const at = await where(f).catch(() => null);
      const scan = at ? await read(at.s, at.id) : null;
      if (!scan) {
        if (!f.isDetached()) gaps.push(off);
        continue;
      }
      if (isMain) view = { w: scan.vw, h: scan.vh };
      let key = frameKeys.get(f);
      if (!key) {
        key = `f${++frameN}`;
        frameKeys.set(f, key);
      }
      frames[key] = { x: off.x - scan.sx, y: off.y - scan.sy, clip: off };
      for (const e of scan.els)
        els.push({ ...e, x: e.x + off.x, y: e.y + off.y, clip: off, frame: key });
    }
    return { t, els, gaps, frames, view: [view.w, view.h] };
  };

  let stopped = false;
  const onDetach = (f: Frame) => {
    void owners
      .get(f)
      ?.dispose()
      .catch(() => undefined);
    owners.delete(f);
    // biome-ignore lint/plugin: out-of-process frame sessions, not a page session
    void own
      .get(f)
      ?.detach()
      .catch(() => undefined);
    own.delete(f);
  };
  page.on("framedetached", onDetach);
  // the first read proves the mask works; the film starts after it
  samples.push(await sample());
  if (samples[0]?.gaps.some((g) => g.w >= view.w && g.h >= view.h))
    throw new Error("film mask: cannot read the page");
  const loop = (async () => {
    while (!stopped && !page.isClosed()) {
      const t0 = Date.now();
      samples.push(
        await sample().catch(() => ({
          t: t0,
          els: [],
          gaps: [{ x: 0, y: 0, w: view.w, h: view.h }],
        })),
      );
      await new Promise((r) => setTimeout(r, Math.max(0, everyMs - (Date.now() - t0))));
    }
  })();
  return {
    async stop() {
      stopped = true;
      await loop;
      if (!page.isClosed())
        samples.push(await sample().catch(() => ({ t: Date.now(), els: [], gaps: [] })));
      page.off("framedetached", onDetach);
      await Promise.all([...owners.values()].map((h) => h?.dispose().catch(() => undefined)));
      // biome-ignore lint/plugin: out-of-process frame sessions, not a page session
      await Promise.all([...own.values()].map((s) => s?.detach().catch(() => undefined)));
      return samples;
    },
  };
}

/**
 * An element seen in one sample but not the next (or the last) is set in that sample too, where its
 * frame's scroll puts it: it may have come or gone, and moved, between the two.
 */
function withNeighbours(sorted: MaskSample[]): MaskSample[] {
  const out = sorted.map((s) => ({ ...s, els: [...s.els] }));
  const place = (e: MaskEl, from: MaskSample, to: MaskSample, into: MaskEl[]) => {
    const a = e.frame ? from.frames?.[e.frame] : undefined;
    const b = e.frame ? to.frames?.[e.frame] : undefined;
    if (!a || !b) return;
    into.push({ ...e, hit: false, x: e.x - a.x + b.x, y: e.y - a.y + b.y, clip: b.clip });
  };
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1] as MaskSample;
    const s = sorted[i] as MaskSample;
    const inP = new Set(p.els.map((e) => e.id));
    const inS = new Set(s.els.map((e) => e.id));
    for (const e of s.els) if (!inP.has(e.id)) place(e, s, p, (out[i - 1] as MaskSample).els);
    for (const e of p.els) if (!inS.has(e.id)) place(e, p, s, (out[i] as MaskSample).els);
  }
  return out;
}

function hull(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function clip(b: Box, to: Box): Box | null {
  const x = Math.max(b.x, to.x);
  const y = Math.max(b.y, to.y);
  const w = Math.min(b.x + b.w, to.x + to.w) - x;
  const h = Math.min(b.y + b.h, to.y + to.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** The hands' typed runs: a `focus`, then its keys (backspace honoured), until the next focus or load. */
export function typedRuns(
  events: readonly { kind: string; t: number; key?: string; box?: Box }[],
): { t: number; end: number; box: Box; text: string }[] {
  const runs: { t: number; end: number; box: Box; text: string }[] = [];
  let cur: (typeof runs)[number] | null = null;
  for (const e of events) {
    if (e.kind === "focus" && e.box) {
      if (cur) cur.end = e.t;
      cur = { t: e.t, end: Number.POSITIVE_INFINITY, box: e.box, text: "" };
      runs.push(cur);
    } else if (e.kind === "load") {
      if (cur) cur.end = e.t;
      cur = null;
    } else if (e.kind === "key" && cur && e.key) {
      if (e.key === "Backspace") cur.text = cur.text.slice(0, -1);
      else if ([...e.key].length === 1) cur.text += e.key;
    }
  }
  return runs;
}

/** Pad round each box, CSS px: a frame's border, a caret, a focus ring. */
export const MASK_PAD = 6;
/** A frame takes the boxes of samples this close to its paint time, ms. */
export const MASK_NEAR_MS = 2 * MASK_EVERY_MS + 50;

/**
 * The boxes each kept frame needs, as video segments. Each frame takes the samples around its own
 * paint time (the one before, the one after, any within MASK_NEAR_MS): every element that ever
 * matched, every gap, every typed field whose keys spelled a value.
 */
export function maskPlan(o: {
  samples: readonly MaskSample[];
  events: readonly { kind: string; t: number; key?: string; box?: Box }[];
  terms: MaskTerms;
  /** Each kept frame's paint time (epoch ms). */
  frames: readonly number[];
  /** The take's CSS view, and each kept frame's; null: an odd frame. A frame off the take's view, or
   * off its samples' view, is boxed whole. */
  view?: [number, number];
  views?: readonly ([number, number] | null)[];
  /** Frame `i` shown from slot `s` for `n` slots (`holds`). */
  runs: readonly { i: number; n: number }[];
  start: number;
  fps: number;
  /** Video px per CSS px, and the video's size. */
  scale: number;
  size: [number, number];
}): { segments: MaskSegment[]; record: Omit<MaskRecord, "values"> } {
  const samples = withNeighbours([...o.samples].sort((a, b) => a.t - b.t));
  const flagged = new Set<string>();
  for (const s of samples) for (const e of s.els) if (e.hit) flagged.add(e.id);
  // from the source: keys that spelled a value mark the field under their focus box
  const fixed: { t0: number; t1: number; box: Box }[] = [];
  for (const run of typedRuns(o.events)) {
    if (!maskHit(run.text, o.terms)) continue;
    const cx = run.box.x + run.box.w / 2;
    const cy = run.box.y + run.box.h / 2;
    let found = false;
    for (const s of samples) {
      if (s.t < run.t - MASK_NEAR_MS || s.t > run.t + 5_000) continue;
      for (const e of s.els)
        if (cx >= e.x && cx <= e.x + e.w && cy >= e.y && cy <= e.y + e.h) {
          flagged.add(e.id);
          found = true;
        }
    }
    const nextLoad = o.events.find((e) => e.kind === "load" && e.t > run.t)?.t;
    if (!found) fixed.push({ t0: run.t, t1: nextLoad ?? Number.POSITIVE_INFINITY, box: run.box });
  }
  const sameView = (a?: readonly [number, number] | null, b?: readonly [number, number] | null) =>
    // a screencast view may carry a fraction
    !a || !b || (Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1);
  // each frame's boxes, CSS px
  const boxesAt = (at: number, view?: [number, number] | null): Box[] => {
    const near: MaskSample[] = [];
    let before: MaskSample | undefined;
    let after: MaskSample | undefined;
    for (const s of samples) {
      if (s.t <= at) before = s;
      else if (!after) after = s;
      if (Math.abs(s.t - at) <= MASK_NEAR_MS) near.push(s);
    }
    const use = new Set([...near, ...(before ? [before] : []), ...(after ? [after] : [])]);
    // boxes in another view's px would miss: the whole frame instead
    const whole = {
      x: -MASK_PAD,
      y: -MASK_PAD,
      w: Number.MAX_SAFE_INTEGER,
      h: Number.MAX_SAFE_INTEGER,
    };
    if (view === null || !sameView(view, o.view) || [...use].some((s) => !sameView(s.view, view)))
      return [whole];
    const out: Box[] = [];
    // an element that moved (a scroll) is boxed over its whole path: the frame may paint between samples
    const path = new Map<string, { box: Box; clip?: Box }>();
    for (const s of use) {
      for (const e of s.els) {
        if (!flagged.has(e.id)) continue;
        const was = path.get(e.id);
        path.set(e.id, {
          box: was ? hull(was.box, e) : e,
          ...(e.clip ? { clip: was?.clip ? hull(was.clip, e.clip) : e.clip } : {}),
        });
      }
      out.push(...s.gaps);
    }
    for (const { box, clip: to } of path.values()) {
      const c = to ? clip(box, to) : box;
      if (c) out.push(c);
    }
    for (const f of fixed) if (at >= f.t0 - MASK_NEAR_MS && at <= f.t1) out.push(f.box);
    return out;
  };
  const [W, H] = o.size;
  const px = (b: Box): Box | null => {
    const x = Math.max(0, Math.floor((b.x - MASK_PAD) * o.scale));
    const y = Math.max(0, Math.floor((b.y - MASK_PAD) * o.scale));
    const w = Math.min(W, Math.ceil((b.x + b.w + MASK_PAD) * o.scale)) - x;
    const h = Math.min(H, Math.ceil((b.y + b.h + MASK_PAD) * o.scale)) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  };
  // per box, its time ranges; runs that touch merge
  const open = new Map<string, MaskSegment>();
  const segments: MaskSegment[] = [];
  let slot = 0;
  for (const r of o.runs) {
    const t0 = slot / o.fps;
    const t1 = (slot + r.n) / o.fps;
    slot += r.n;
    const at = o.frames[r.i];
    const here = new Set<string>();
    for (const b of at === undefined ? [] : boxesAt(at, o.views?.[r.i])) {
      const p = px(b);
      if (!p) continue;
      const key = `${p.x},${p.y},${p.w},${p.h}`;
      if (here.has(key)) continue;
      here.add(key);
      const seg = open.get(key);
      if (seg && seg.t1 === t0) seg.t1 = t1;
      else {
        const s = { ...p, t0, t1 };
        open.set(key, s);
        segments.push(s);
      }
    }
  }
  return {
    segments,
    record: {
      boxes: segments.length,
      samples: samples.length,
      flagged: flagged.size,
      gaps: samples.filter((s) => s.gaps.length).length,
    },
  };
}

/** The segments as ffmpeg `drawbox` filters; each on for its frames' time (a frame's pts is its first slot). */
export function drawboxes(segments: readonly MaskSegment[]): string {
  const eps = 0.0005;
  return segments
    .map(
      (s) =>
        `drawbox=x=${s.x}:y=${s.y}:w=${s.w}:h=${s.h}:color=black:t=fill:enable='between(t,${(s.t0 - eps).toFixed(4)},${(s.t1 - eps).toFixed(4)})'`,
    )
    .join(",");
}

/** A pane's events with a mask: printable keys as "•", listed values gone from every string. */
export function redactEvents<E extends { kind: string }>(
  events: readonly E[],
  terms: MaskTerms,
): E[] {
  const strip = (s: string) => {
    let out = s;
    for (const t of terms.text)
      for (let at = out.toLowerCase().indexOf(t); at >= 0; at = out.toLowerCase().indexOf(t))
        out = `${out.slice(0, at)}•••${out.slice(at + t.length)}`;
    return maskHit(out, terms) ? "•••" : out;
  };
  return events.map((e) => {
    const r = e as unknown as Record<string, unknown>;
    if (e.kind === "key" && typeof r.key === "string" && [...r.key].length === 1)
      return { ...e, key: "•" };
    const o: Record<string, unknown> = { ...r };
    for (const [k, v] of Object.entries(o))
      if (typeof v === "string" && k !== "kind") o[k] = strip(v);
    return o as unknown as E;
  });
}
