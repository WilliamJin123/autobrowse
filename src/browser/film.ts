/**
 * Film: a browser session that records itself as a take (designs/2026-10-24-film.md).
 *
 * Each page is a pane: its screencast frames (sharp at 2x) and every act the
 * hands did on it (`HandsLog`), on one clock, epoch ms. When the page or the
 * session closes, ffmpeg makes `<pane>.mp4`: each frame once, held until the
 * next, on a 1/fps s clock (60 unless the take asks for fewer); `<pane>.json` says the rest. The cursor
 * is not filmed: an editor draws it from the log.
 *
 * Panes from several processes share a take folder (a tape's terminal and
 * each command it typed), so each pane claims its own name with an exclusive
 * create, and no file is written by two.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, join } from "node:path";
import type { BrowserContext, Page } from "playwright";
import {
  drawboxes,
  type MaskRecord,
  maskPlan,
  maskTerms,
  redactEvents,
  startMaskSampler,
} from "./film-mask.js";
import type { HandEvent, HandsLog } from "./human/index.js";
import { pageCdp } from "./page-cdp.js";
import { pageCall } from "./page-world.js";

export interface FilmOptions {
  /** The take folder. */
  dir: string;
  /** The page, CSS px. */
  size: { width: number; height: number };
  /** Values boxed in the frames only (a phone, an email, an address): `browser/film-mask`. */
  mask?: readonly string[];
  /** Frames a second, 1 to 60 (default 60): a timelapse takes ~8; frames past the rate are dropped at capture. */
  fps?: number;
}

/** Frames at this many device px per CSS px: a 1.8x zoom stays sharp. */
export const FILM_SCALE = 2;
export const FILM_SIZE = { width: 1920, height: 1080 };
/** Every pane's mp4 keeps time in slots of 1/this s by default, whatever rate the page painted at. */
export const FILM_FPS = 60;
/** A take's rate: a whole number 1 to 60; anything else is the default. */
export const filmFps = (fps: number | undefined): number =>
  fps !== undefined && Number.isFinite(fps)
    ? Math.min(FILM_FPS, Math.max(1, Math.round(fps)))
    : FILM_FPS;

/** A flow step's overlay row, at its start; an editor draws the overlay from these. */
export interface StepEvent {
  kind: "step";
  t: number;
  cmd: string;
  what: string;
  ok: boolean;
  ms: number;
  note: string;
}

export type PaneEvent = HandEvent | { kind: "load"; t: number; url: string } | StepEvent;

export interface Pane {
  name: string;
  /** The mp4, beside this file. */
  file: string;
  kind: "web" | "term";
  /** Epoch ms: the video's first frame shows at `start`. */
  start: number;
  end: number;
  /** CSS px of the page; points in `events` are in these. */
  size: [number, number];
  /** Video px per CSS px. */
  scale: number;
  /** The video's frames a second; absent: 60. */
  fps?: number;
  /** `t` is ms from `start`. */
  events: PaneEvent[];
  /** Contact sheets beside the mp4: the first frame and each scene change, 4x4 a sheet. */
  sheets?: string[];
  /** A masked pane: what it boxed. Absent: nothing was masked. */
  mask?: MaskRecord;
}

/** A tool filming runs, and how to get it. */
export interface Need {
  bin: string;
  for: string;
  install: string;
}

export const FILM_NEEDS: readonly Need[] = [
  { bin: "ffmpeg", for: "each pane's mp4", install: "brew install ffmpeg (or FFMPEG=<path>)" },
  { bin: "ttyd", for: "a tape's terminal pane", install: "brew install ttyd" },
];

/** `FFMPEG`, else `ffmpeg` on the PATH. */
export const ffmpegBin = (env = process.env) => env.FFMPEG || "ffmpeg";

/** Whether a binary runs: a path that is executable, or a name on the PATH. */
export function onPath(bin: string, env = process.env): boolean {
  const runs = (p: string) => {
    try {
      accessSync(p, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (bin.includes("/")) return runs(bin);
  return (env.PATH ?? "").split(delimiter).some((d) => d && runs(join(d, bin)));
}

/** The needs that are missing, as lines to print; empty when all are there. */
export function missingNeeds(bins: readonly string[], env = process.env): string[] {
  return FILM_NEEDS.filter((n) => bins.includes(n.bin))
    .filter((n) => !onPath(n.bin === "ffmpeg" ? ffmpegBin(env) : n.bin, env))
    .map((n) => `${n.bin} is missing, for ${n.for}: ${n.install}`);
}

export function assertNeeds(bins: readonly string[], env = process.env): void {
  const missing = missingNeeds(bins, env);
  if (missing.length) throw new Error(`film: ${missing.join("; ")}`);
}

/** Launch geometry for a filmed local browser: no emulated viewport, Chrome itself at 2x. */
export function filmGeometry(size: FilmOptions["size"]) {
  return {
    viewport: null,
    args: [
      `--window-size=${size.width},${size.height}`,
      `--force-device-scale-factor=${FILM_SCALE}`,
    ],
  };
}

/** `1920x1080` → a size; anything else is the default. */
export function filmSizeOf(s: string | undefined): FilmOptions["size"] {
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(s ?? "");
  return m ? { width: Number(m[1]), height: Number(m[2]) } : FILM_SIZE;
}

/** The page each pane films: the hands' log goes to it. */
const filming = new WeakMap<Page, Recorder>();

/** A live watcher per page: the overlay's cursor. */
const watching = new WeakMap<Page, (e: HandEvent) => void>();
/** Watch a page's hands; null stops. One watcher a page: the newest wins. */
export function watchHands(page: Page, fn: ((e: HandEvent) => void) | null): void {
  if (fn) watching.set(page, fn);
  else watching.delete(page);
}

/** The hands' log for every page: its film and its watcher; a page with neither drops it. */
export const handsLog: HandsLog = (page, e) => {
  filming.get(page)?.note(e);
  watching.get(page)?.(e);
};
/** A step's row into the page's film; no-op when unfilmed. */
export const filmStep = (page: Page, e: StepEvent) => filming.get(page)?.note(e);

/** The first free `<kind>-<n>.json` in the folder, claimed. Names: `term`, `web-1`, `web-2`. */
async function claim(dir: string, kind: Pane["kind"], start: number): Promise<string> {
  for (let n = 1; n < 1_000; n++) {
    const name = kind === "term" && n === 1 ? "term" : `${kind}-${n}`;
    try {
      const f = await open(join(dir, `${name}.json`), "wx");
      await f.writeFile(JSON.stringify({ name, kind, start, filming: true }));
      await f.close();
      return name;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new Error(`film: no free ${kind} pane name in ${dir}`);
}

/** A JPEG's pixel size, from its frame header. */
export function jpegSize(b: Buffer): [number, number] | null {
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1] as number;
    const len = b.readUInt16BE(i + 2);
    // SOF0..SOF15 carry the size; C4 (DHT), C8 and CC are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + len;
  }
  return null;
}

export interface Frame {
  file: string;
  at: number;
  /** Device px of the JPEG; null when its header did not say. */
  px: [number, number] | null;
  /** CSS px of the page it shows. */
  view: [number, number];
}

/**
 * The frames a pane keeps, and the take's size: the most common one (a full-page shot or a resize
 * paints a few frames of another). Frames before the first of that size go: the window was still
 * settling (`fitWindow`). A later odd one stays, fitted into the size; `odd` marks it.
 */
export function settledFrames(frames: readonly Frame[]): {
  frames: Frame[];
  px: [number, number] | null;
  view: [number, number] | null;
  /** Per kept frame: its px or view is not the take's. */
  odd: boolean[];
} {
  const key = (v: readonly [number, number]) => `${Math.round(v[0])}x${Math.round(v[1])}`;
  const top = <T extends readonly [number, number]>(vs: T[]): T | null => {
    const n = new Map<string, number>();
    let best: T | null = null;
    let most = 0;
    // a tie goes to the later size
    for (const v of vs) {
      const c = (n.get(key(v)) ?? 0) + 1;
      n.set(key(v), c);
      if (c >= most) [best, most] = [v, c];
    }
    return best;
  };
  const px = top(frames.flatMap((f) => (f.px ? [f.px] : [])));
  const sized = px ? frames.filter((f) => f.px && key(f.px) === key(px)) : frames;
  const view = top(sized.map((f) => f.view));
  const first = px ? frames.findIndex((f) => f.px && key(f.px) === key(px)) : 0;
  const kept = frames.slice(Math.max(0, first));
  const odd = kept.map(
    (f) =>
      (px !== null && f.px !== null && key(f.px) !== key(px)) ||
      (view !== null && key(f.view) !== key(view)),
  );
  return { frames: kept, px, view, odd };
}

/**
 * Which frame each 1/fps s of the video shows, for frames that came only when
 * the page changed: the latest one painted by then, the first from `start`,
 * the last until `end`.
 *
 */
export function cfrPlan(
  frames: readonly Frame[],
  start: number,
  end: number,
  fps = FILM_FPS,
): number[] {
  const slots = Math.max(1, Math.ceil(((end - start) * fps) / 1000));
  const plan: number[] = [];
  let i = 0;
  for (let k = 0; k < slots; k++) {
    const at = start + (k * 1000) / fps;
    while (i + 1 < frames.length && (frames[i + 1] as Frame).at <= at) i++;
    plan.push(i);
  }
  return plan;
}

/** The slot whose start first shows a frame painted at `at` (cfrPlan's rule): a later frame of the same slot replaces it. */
export const slotOf = (at: number, start: number, fps: number) =>
  Math.max(0, Math.ceil(((at - start) * fps) / 1000));

export interface Recorder {
  readonly name: string;
  note(e: PaneEvent): void;
  /** Stop, encode, write the pane; the frames go. Null when the page never painted. */
  stop(): Promise<Pane | null>;
}

/** Film one page as a pane of the take; `size` is the page it should be. */
export async function filmPage(
  page: Page,
  dir: string,
  kind: Pane["kind"] = "web",
  size: FilmOptions["size"] = FILM_SIZE,
  mask: readonly string[] = [],
  fps = FILM_FPS,
): Promise<Recorder> {
  fps = filmFps(fps);
  await mkdir(dir, { recursive: true });
  await fitWindow(page, size).catch(() => undefined);
  const values = mask.filter((v) => v.trim());
  const terms = values.length ? maskTerms(values) : null;
  // before the claim: a mask that cannot read the page films nothing
  const sampler = terms ? await startMaskSampler(page, terms, size) : null;
  const start = Date.now();
  const name = await claim(dir, kind, start);
  const framesDir = join(dir, `.${name}-frames`);
  await mkdir(framesDir, { recursive: true });
  const frames: Frame[] = [];
  const writes = new Set<Promise<void>>();
  const events: PaneEvent[] = [];
  const view0 = await innerSize(page).catch((): [number, number] => [size.width, size.height]);
  const keep = (data: Buffer, at: number, view: [number, number]) => {
    const file = `${String(frames.length).padStart(6, "0")}.jpg`;
    frames.push({ file, at, px: jpegSize(data), view });
    const w = writeFile(join(framesDir, file), data).finally(() => writes.delete(w));
    writes.add(w);
  };
  // under 60 fps: one frame a slot, the slot's last (the one cfrPlan shows), held in memory until the next slot
  let held: { data: Buffer; at: number; view: [number, number]; slot: number } | null = null;
  const flush = () => {
    if (held) keep(held.data, held.at, held.view);
    held = null;
  };
  await page.screencast.start({
    size: { width: view0[0] * FILM_SCALE, height: view0[1] * FILM_SCALE },
    quality: 90,
    onFrame: ({ data, timestamp, viewportWidth, viewportHeight }) => {
      const view: [number, number] = [viewportWidth, viewportHeight];
      if (fps >= FILM_FPS) return keep(data, timestamp, view);
      const slot = slotOf(timestamp, start, fps);
      if (held && held.slot !== slot) flush();
      held = { data, at: timestamp, view, slot };
    },
  });
  const onNav = (frame: ReturnType<Page["mainFrame"]>) => {
    if (frame === page.mainFrame()) rec.note({ kind: "load", t: Date.now(), url: frame.url() });
  };
  page.on("framenavigated", onNav);
  let stopped: Promise<Pane | null> | null = null;
  const rec: Recorder = {
    name,
    note(e) {
      if (!stopped) events.push({ ...e, t: e.t - start } as PaneEvent);
    },
    stop() {
      stopped ??= (async () => {
        const end = Date.now();
        filming.delete(page);
        page.off("framenavigated", onNav);
        await page.screencast.stop().catch(() => undefined);
        flush();
        const samples = (await sampler?.stop()) ?? [];
        await Promise.all([...writes]);
        const kept = settledFrames(frames);
        const last = kept.frames.at(-1);
        if (!last) {
          await rm(join(dir, `${name}.json`), { force: true });
          await rm(framesDir, { recursive: true, force: true });
          return null;
        }
        const file = `${name}.mp4`;
        const [w, h] = kept.view ?? last.view;
        const px = kept.px ?? [w, h];
        const plan = cfrPlan(kept.frames, start, end, fps);
        const masked =
          terms &&
          maskPlan({
            samples,
            // pane events keep ms from start; samples keep epoch ms
            events: events.map((e) => ({ ...e, t: e.t + start })),
            terms,
            frames: kept.frames.map((f) => f.at),
            view: [w, h],
            views: kept.frames.map((f, i) => (kept.odd[i] ? null : f.view)),
            runs: holds(plan),
            start,
            fps,
            scale: px[0] / w,
            size: [px[0] & ~1, px[1] & ~1],
          });
        try {
          await encode(
            plan,
            (i) => join(framesDir, (kept.frames[i] as Frame).file),
            px,
            join(dir, file),
            masked ? drawboxes(masked.segments) : "",
            fps,
          );
        } finally {
          // a masked pane's raw frames never outlive the encode
          if (terms) await rm(framesDir, { recursive: true, force: true });
        }
        // a failed sheet costs the sheet, never the take
        const sheets = await contactSheet(join(dir, file), join(dir, name)).catch(() => []);
        const pane: Pane = {
          name,
          file,
          kind,
          start,
          end,
          size: [w, h],
          scale: px[0] / w,
          ...(fps !== FILM_FPS ? { fps } : {}),
          events: terms ? redactEvents(events, terms) : events,
          ...(sheets.length ? { sheets } : {}),
          ...(masked ? { mask: { values: values.length, ...masked.record } } : {}),
        };
        const tmp = join(dir, `.${name}.json`);
        await writeFile(tmp, `${JSON.stringify(pane)}\n`);
        await rename(tmp, join(dir, `${name}.json`));
        await rm(framesDir, { recursive: true, force: true });
        return pane;
      })();
      return stopped;
    },
  };
  filming.set(page, rec);
  // a take that fails is the session's close to report: it asks for the same stop
  page.once("close", () => void rec.stop().catch(() => undefined));
  return rec;
}

const innerSize = (page: Page) => pageCall(page, "frame.innerSize");

/**
 * Grow the window until the page is `size`. `--window-size` counts the window's own frame in
 * Chrome (not in Playwright's bundle), so a 1920x1080 window holds a 1920x993 page.
 */
async function fitWindow(page: Page, size: FilmOptions["size"]): Promise<void> {
  const [w, h] = await innerSize(page);
  if (w === size.width && h === size.height) return;
  const cdp = await pageCdp(page);
  const { windowId, bounds } = await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds", {
    windowId,
    bounds: {
      width: (bounds.width ?? w) + size.width - w,
      height: (bounds.height ?? h) + size.height - h,
    },
  });
  for (let i = 0; i < 20; i++) {
    const [w2, h2] = await innerSize(page);
    if (w2 === size.width && h2 === size.height) return;
    await page.waitForTimeout(50);
  }
}

/** A plan as runs: frame `i` held for `n` slots. */
export function holds(plan: readonly number[]): { i: number; n: number }[] {
  const runs: { i: number; n: number }[] = [];
  for (const i of plan) {
    const last = runs.at(-1);
    if (last?.i === i) last.n++;
    else runs.push({ i, n: 1 });
  }
  return runs;
}

/**
 * The runs as an ffconcat list: each JPEG once, held its slots. `framerate <fps>` puts the image
 * demuxer on the 1/fps s clock (its default 1/25 s rounds each hold). Concat drops the last
 * entry's duration, so the last slot is its own entry, and the video ends on the plan's last slot.
 */
export function ffconcat(
  runs: readonly { i: number; n: number }[],
  fileOf: (i: number) => string,
  fps = FILM_FPS,
) {
  const quote = (f: string) => `'${f.replaceAll("'", "'\\''")}'`;
  const entry = (i: number, n: number) =>
    `file ${quote(fileOf(i))}\noption framerate ${fps}\nduration ${(n / fps).toFixed(6)}\n`;
  const last = runs.at(-1);
  if (!last) return "ffconcat version 1.0\n";
  const body = [
    ...runs.slice(0, -1).map((r) => entry(r.i, r.n)),
    last.n > 1 ? entry(last.i, last.n - 1) : "",
  ];
  return `ffconcat version 1.0\n${body.join("")}${entry(last.i, 1)}`;
}

/** Every frame at w x h: an odd one fitted inside, centred. */
const fitInto = (w: number, h: number) =>
  `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`;

/** A plan's frames as an mp4 a browser and an editor both play: H.264, on the 1/fps s clock, even sides. */
async function encode(
  plan: readonly number[],
  fileOf: (i: number) => string,
  px: [number, number],
  out: string,
  /** More filters after the fit (the mask's boxes). */
  more = "",
  fps = FILM_FPS,
) {
  const [w, h] = [px[0] & ~1, px[1] & ~1];
  const list = `${out}.ffconcat`;
  const graph = `${out}.vf`;
  await writeFile(list, ffconcat(holds(plan), fileOf, fps));
  // a script file: hundreds of boxes outgrow one argument
  await writeFile(graph, more ? `${fitInto(w, h)},${more}` : fitInto(w, h));
  await ffmpeg(
    [
      ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list],
      // Only the frames the page painted, each on its 1/fps s slot: a still page costs nothing.
      ["-fps_mode", "vfr", "-filter_script:v", graph],
      // No B-frames: with them a held frame's dts runs ahead, and the mp4 comes out short.
      ["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-bf", "0"],
      ["-video_track_timescale", String(fps * 1000)],
      ["-movflags", "+faststart", out],
    ].flat(),
    out,
  ).finally(() => Promise.all([rm(list, { force: true }), rm(graph, { force: true })]));
}

async function ffmpeg(args: string[], out: string): Promise<void> {
  const ff = spawn(ffmpegBin(), args, { stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  ff.stderr.on("data", (b: Buffer) => {
    said = (said + b.toString()).slice(-2_000);
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", resolve);
  });
  if (code !== 0)
    throw new Error(`film: ffmpeg failed for ${out}: ${said.trim() || `exit ${code}`}`);
}

/** Scene score past which a frame starts a new tile; a page that only scrolled a little stays one. */
export const SHEET_SCENE = 0.08;
export const SHEET_TILE = { cols: 4, rows: 4, width: 480 };

/**
 * A video's contact sheets (agent-browser's `--contact-sheet`): the first frame and each scene
 * change, tiled in order, so a run is checked without watching it. `<base>-sheet-NN.png`, one per
 * 16 tiles; the last one partly filled.
 */
export async function contactSheet(video: string, base: string): Promise<string[]> {
  const { cols, rows, width } = SHEET_TILE;
  const pattern = `${base}-sheet-%02d.png`;
  await ffmpeg(
    [
      ["-y", "-loglevel", "error", "-i", video],
      [
        "-vf",
        `select=eq(n\\,0)+gt(scene\\,${SHEET_SCENE}),scale=${width}:-2,tile=${cols}x${rows}:padding=4:margin=4:color=white`,
      ],
      ["-fps_mode", "vfr", "-start_number", "1", pattern],
    ].flat(),
    pattern,
  );
  const dir = dirname(base);
  const stem = basename(base);
  return (await readdir(dir))
    .filter((f) => f.startsWith(`${stem}-sheet-`) && f.endsWith(".png"))
    .sort();
}

/** Film every page a context opens, now and later; `stop` ends them all. */
export async function filmContext(
  context: BrowserContext,
  film: FilmOptions,
): Promise<{ stop(): Promise<void> }> {
  assertNeeds(["ffmpeg"]);
  const recs: Promise<Recorder | null>[] = [];
  const add = (page: Page) => {
    const rec = filmPage(page, film.dir, "web", film.size, film.mask, film.fps).catch(
      (err: Error) => {
        // a masked page that cannot be read is never filmed
        console.error(`autobrowse film: ${err.message}`);
        return null;
      },
    );
    recs.push(rec);
    return rec;
  };
  // The first pages film before the session is handed out: nothing else claims their screencast.
  await Promise.all(context.pages().map(add));
  context.on("page", add);
  return {
    async stop() {
      context.off("page", add);
      const all = await Promise.all(recs);
      await Promise.all(all.map((r) => r?.stop()));
    },
  };
}

/** A take folder's finished panes, by name; still-filming claims are left out. */
export async function takePanes(dir: string): Promise<Pane[]> {
  if (!existsSync(dir)) return [];
  const panes: Pane[] = [];
  for (const f of (await readdir(dir)).filter((n) => /^(term|web)(-\d+)?\.json$/.test(n)).sort()) {
    const p = JSON.parse(await readFile(join(dir, f), "utf8")) as Pane & { filming?: boolean };
    if (!p.filming && p.name) panes.push(p);
  }
  return panes;
}
