/**
 * Captchas: find one on the page and solve it the way a person would, with
 * the same hands (`browser/human`) every other act uses.
 *
 *   checkbox  "I'm not a robot" (reCAPTCHA, hCaptcha, Cloudflare Turnstile):
 *             one human click, then wait for the tick
 *   grid      "select all squares with traffic lights": the challenge is
 *             photographed, the eyes name the squares, the hands click them
 *             and press Verify; new squares fading in are looked at again.
 *             hCaptcha's canvas tasks ("click the…", "drag the animal into
 *             its outline") have no squares: the eyes give points to click
 *             or a drag, or say skip for a fresh task
 *   text      a picture of letters beside a box: the eyes read, the hands type
 *   slider    a puzzle piece to drag into its gap: the eyes say how far.
 *             DataDome's ("Verification Required", a captcha-delivery.com
 *             frame) needs no eyes: its canvases are read (`gap.ts`) and the
 *             handle slides as a thumb does (`Hands.slide`). Two drags a
 *             solve; its ban page (`t=bv`) is `banned`: a new IP, not a solve
 *   hold      "press and hold" (HUMAN, on Microsoft's signup): the button is
 *             held down until the challenge lets go
 *
 * The eyes are any model that can see (`Eyes`): the picture is the captcha
 * box alone, cut from the page in memory, never written to disk. Without
 * eyes only the checkbox kind is solved; the rest is a person's. A panel of
 * eyes looks at once and votes (squares by majority, the rest by the answer
 * most others match); the first is the lead and breaks ties. Each look is
 * kept on the outcome (`looks`) for the solve record.
 *
 * This folder imports nothing from autobrowse but the hands and the page
 * world: Playwright's types, `../human` and `../page-world`.
 */
import type { FrameLocator, Locator, Page } from "playwright";
import { takeShot } from "../capture.js";
import type { Hands } from "../human/index.js";
import { pageCall } from "../page-world.js";
import { findGap, HANDLE, handleTravel, type Pixels } from "./gap.js";

export type CaptchaKind = "checkbox" | "grid" | "text" | "slider" | "hold";
export type CaptchaVendor =
  | "recaptcha"
  | "hcaptcha"
  | "turnstile"
  | "human"
  | "datadome"
  | "generic";

export interface Captcha {
  kind: CaptchaKind;
  vendor: CaptchaVendor;
}

/** A model that can see: a PNG and a question in, its answer (JSON text) out. */
export interface Eyes {
  /** Who looks, for the record: `anthropic/claude-sonnet-5-5`. */
  name?: string;
  look(png: Buffer, question: string): Promise<string>;
}

/** One look by the panel: each model's answer, and what the vote chose. */
export interface Look {
  kind: CaptchaKind;
  round: number;
  /** The lead first. `said` null: no answer, or one that did not parse. `agreed`: matched the choice. */
  answers: { eyes: string; ms: number; said: unknown; agreed: boolean; error?: string }[];
  /** null: no answer to act on. */
  chose: unknown;
  /** Answers that match the choice, of `of` that parsed. */
  agree: number;
  of: number;
}

/**
 * Why a solve failed, for code to branch on: `none` nothing found, `no-eyes` a picture with no
 * model that sees, `banned` a block on the IP (DataDome's
 * `t=bv`: a new IP is needed, not another solve), `off` 0 attempts.
 */
export type CaptchaFail = "none" | "no-eyes" | "banned" | "unsolved" | "off";

export type CaptchaOutcome = (
  | { solved: true; kind: CaptchaKind; vendor: CaptchaVendor; rounds: number }
  | {
      solved: false;
      kind: CaptchaKind | null;
      vendor: CaptchaVendor | null;
      reason: string;
      code?: CaptchaFail;
    }
) & { looks?: Look[] };

/** The fail code; an outcome made without one (a fake, an old row) reads by its kind. */
export const failCode = (o: CaptchaOutcome): CaptchaFail | null =>
  o.solved ? null : (o.code ?? (o.kind ? "unsolved" : "none"));

export interface SolveOptions {
  hands: Hands;
  /** Absent: checkboxes only. A list is a panel, the lead first. */
  eyes?: Eyes | readonly Eyes[] | null;
  /** How long one model may look before the panel goes on without it. Default 20s. */
  lookMs?: number;
  /** Challenge rounds before handing it to a person. Default 6. */
  rounds?: number;
  /** How long a tick or a new challenge takes to show. Default 8s. */
  settleMs?: number;
  /** How long a vanished challenge must stay gone to count as solved. Default 3s. */
  goneMs?: number;
}

const T = { timeout: 10_000 };

/** Where each vendor keeps its parts. */
const RECAPTCHA = {
  anchor: 'iframe[src*="recaptcha/api2/anchor"], iframe[src*="recaptcha/enterprise/anchor"]',
  bframe: 'iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"]',
  anchorUrl: /recaptcha\/(api2|enterprise)\/anchor/,
  bframeUrl: /recaptcha\/(api2|enterprise)\/bframe/,
  box: "#recaptcha-anchor",
  ticked: '#recaptcha-anchor[aria-checked="true"]',
  challenge: "#rc-imageselect, .rc-imageselect-challenge",
  tiles: "td.rc-imageselect-tile",
  verify: "#recaptcha-verify-button",
  prompt: ".rc-imageselect-instructions, .rc-imageselect-desc-wrapper",
};
const HCAPTCHA = {
  anchor: 'iframe[src*="hcaptcha.com"][src*="frame=checkbox"]',
  bframe: 'iframe[src*="hcaptcha.com"][src*="frame=challenge"]',
  anchorUrl: /hcaptcha\.com\/.*[#&?]frame=checkbox/,
  bframeUrl: /hcaptcha\.com\/.*[#&?]frame=challenge/,
  box: "#checkbox",
  ticked: '#checkbox[aria-checked="true"]',
  challenge: ".challenge-container, .challenge",
  tiles: ".task-image, .task",
  verify: ".button-submit",
  prompt: ".prompt-text, h2",
};
const TURNSTILE = {
  frame: 'iframe[src*="challenges.cloudflare.com"]',
  box: 'input[type="checkbox"], label',
  response: 'input[name="cf-turnstile-response"]',
};
const GENERIC = {
  picture:
    'img[src*="captcha" i], img[alt*="captcha" i], img[id*="captcha" i], img[class*="captcha" i]',
  input:
    'input[name*="captcha" i], input[id*="captcha" i], input[placeholder*="characters" i], input[aria-label*="captcha" i]',
  slider:
    '.secsdk-captcha-drag-icon, [class*="captcha" i] [class*="slider" i] [class*="btn" i], [class*="captcha" i] [class*="drag" i], [id*="captcha" i] [class*="slider" i]',
  puzzle:
    '[class*="captcha" i][class*="container" i], [class*="captcha" i][class*="verify" i], [id*="captcha" i]',
};

/** DataDome's challenge frame (`t=fe` the slider; `t=bv` a ban, no slider). */
const DATADOME = {
  frame: 'iframe[src*="captcha-delivery.com/captcha"]',
  url: /captcha-delivery\.com\/captcha/,
  ban: /[?&]t=bv(&|$)/,
  root: "#captcha__element",
  handle: ".sliderContainer .slider",
  retry: ".retryLink",
};
/** Drags on DataDome in one solve: each wrong one counts against the IP. */
const DATADOME_DRAGS = 2;

/** DataDome's ban page is showing: its frame says `t=bv`. */
const dataDomeBan = (page: Page): boolean =>
  page.frames().some((f) => DATADOME.url.test(f.url()) && DATADOME.ban.test(f.url()));

/** HUMAN's press-and-hold button, by its label or its words (its frames nest two deep). */
const HOLD =
  '[aria-label*="press & hold" i], [aria-label*="press and hold" i], [role="button"]:has-text("Press & Hold"), button:has-text("Press & Hold")';

const holdButton = (page: Page): Promise<Locator | null> => shown(page, HOLD);

/**
 * Cloudflare's own challenge page puts Turnstile in a closed shadow root:
 * no selector reaches it, but the frame list does. Its box on the page,
 * when one is showing.
 */
async function turnstileBox(
  page: Page,
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  for (const f of page.frames()) {
    if (!f.url().includes("challenges.cloudflare.com")) continue;
    const box = await f
      .frameElement()
      .then((e) => e.boundingBox())
      .catch(() => null);
    if (box && box.width > 0 && box.height > 0) return box;
  }
  return null;
}

const turnstileShown = async (page: Page): Promise<boolean> =>
  (await shown(page, TURNSTILE.frame)) !== null || (await turnstileBox(page)) !== null;

const visible = (l: Locator) =>
  l
    .first()
    .isVisible()
    .catch(() => false);

/**
 * The first visible match in the page or any frame inside it: widgets nest
 * (Facebook's checkpoint puts reCAPTCHA's iframe inside one of its own), so
 * a page-level selector alone misses them.
 */
async function shown(page: Page, selector: string): Promise<Locator | null> {
  for (const f of page.frames()) {
    const l = f.locator(selector);
    if (await visible(l)) return l.first();
  }
  return null;
}

/** A vendor frame's inside: what the solvers look in. */
type Inside = Pick<FrameLocator, "locator">;

/**
 * A vendor's iframe, by its tag in the page or any frame, or else by the
 * frame list: hCaptcha's enterprise build (`secure-api.js`, on Lever)
 * mounts its frames where no selector reaches, like Turnstile's shadow root.
 * A frame counts when its element is visible and has a size on the page.
 */
async function vendorFrame(page: Page, iframe: string, url: RegExp): Promise<Inside | null> {
  const el = await shown(page, iframe);
  if (el) return el.contentFrame();
  for (const f of page.frames()) {
    if (!url.test(f.url())) continue;
    // hCaptcha mounts its challenge frame early and hides it: a size alone is not shown.
    const seen = await f
      .frameElement()
      .then(async (e) => {
        const box = await e.boundingBox();
        return !!box && box.width > 0 && box.height > 0 && (await e.isVisible());
      })
      .catch(() => false);
    if (seen) return f;
  }
  // the challenge as the whole page (DataDome's captcha URL opened on its own)
  const main = page.mainFrame?.();
  return main && url.test(main.url()) ? main : null;
}

/** The inside of a vendor's iframe, wherever on the page it sits. */
async function inside(page: Page, iframe: string, url: RegExp): Promise<Inside> {
  const f = await vendorFrame(page, iframe, url);
  if (!f) throw new Error("the captcha frame went away");
  return f;
}

const challengeOpen = async (page: Page, parts: typeof RECAPTCHA | typeof HCAPTCHA) =>
  (await vendorFrame(page, parts.bframe, parts.bframeUrl)) !== null;

/** The captcha on the page, the challenge before its checkbox (an open challenge is what is asked now). */
export async function findCaptcha(page: Page): Promise<Captcha | null> {
  const on = async (selector: string) => (await shown(page, selector)) !== null;
  const has = async (selector: string, url: RegExp) =>
    (await vendorFrame(page, selector, url)) !== null;
  if (await has(RECAPTCHA.bframe, RECAPTCHA.bframeUrl))
    return { kind: "grid", vendor: "recaptcha" };
  if (await has(HCAPTCHA.bframe, HCAPTCHA.bframeUrl)) return { kind: "grid", vendor: "hcaptcha" };
  if (await has(RECAPTCHA.anchor, RECAPTCHA.anchorUrl))
    return { kind: "checkbox", vendor: "recaptcha" };
  if (await has(HCAPTCHA.anchor, HCAPTCHA.anchorUrl))
    return { kind: "checkbox", vendor: "hcaptcha" };
  if (await turnstileShown(page)) return { kind: "checkbox", vendor: "turnstile" };
  if (await holdButton(page)) return { kind: "hold", vendor: "human" };
  if (await has(DATADOME.frame, DATADOME.url)) return { kind: "slider", vendor: "datadome" };
  if (await on(GENERIC.slider)) return { kind: "slider", vendor: "generic" };
  if ((await on(GENERIC.picture)) && (await on(GENERIC.input)))
    return { kind: "text", vendor: "generic" };
  return null;
}

/** Solve whatever captcha the page shows, a round at a time, until it is gone or the rounds run out. */
export async function solveCaptcha(page: Page, o: SolveOptions): Promise<CaptchaOutcome> {
  const looks: Look[] = [];
  const out = await solveRounds(page, o, looks);
  return looks.length ? { ...out, looks } : out;
}

async function solveRounds(page: Page, o: SolveOptions, looks: Look[]): Promise<CaptchaOutcome> {
  const rounds = o.rounds ?? 6;
  const settle = o.settleMs ?? 8_000;
  const eyes = o.eyes ? ([] as Eyes[]).concat(o.eyes) : [];
  let last: Captcha | null = null;
  let drags = 0;
  for (let round = 1; round <= rounds; round++) {
    let now = await findCaptcha(page);
    if (!now) {
      if (!last)
        return {
          solved: false,
          kind: null,
          vendor: null,
          reason: "no captcha on the page",
          code: "none",
        };
      // hCaptcha hides its frame between puzzles: gone counts only if it stays gone.
      await page.waitForTimeout(o.goneMs ?? 3_000);
      now = await findCaptcha(page);
      if (!now) return { solved: true, ...last, rounds: round - 1 };
    }
    last = now;
    if (now.vendor === "datadome" && dataDomeBan(page))
      return {
        solved: false,
        ...now,
        reason: "DataDome blocked this IP (t=bv): it needs a new IP, not another solve",
        code: "banned",
      };
    if (now.vendor === "datadome" && drags++ >= DATADOME_DRAGS)
      return {
        solved: false,
        ...now,
        reason: `DataDome's slider still there after ${DATADOME_DRAGS} drags`,
        code: "unsolved",
      };
    if (now.kind !== "checkbox" && now.kind !== "hold" && now.vendor !== "datadome" && !eyes.length)
      return {
        solved: false,
        ...now,
        reason: `a ${now.kind} captcha needs eyes (a model that sees)`,
        code: "no-eyes",
      };
    const panel = panelOf(eyes, o.lookMs ?? 20_000, (look) =>
      looks.push({ kind: (now as Captcha).kind, round, ...look }),
    );
    let done: Step;
    try {
      done =
        now.kind === "checkbox"
          ? await tick(page, now.vendor, o.hands, settle)
          : now.kind === "hold"
            ? await hold(page, o.hands, settle)
            : now.kind === "grid"
              ? await pickSquares(page, now.vendor, o.hands, panel, settle)
              : now.kind === "text"
                ? await readLetters(page, o.hands, panel)
                : now.vendor === "datadome"
                  ? await dataDome(page, o.hands, settle)
                  : await slide(page, o.hands, panel, settle);
    } catch (err) {
      // A model that cannot see, a part that moved: the person's, with the reason.
      const why = err instanceof Error ? (err.message.split("\n")[0] ?? "") : String(err);
      return { solved: false, ...now, reason: why.slice(0, 160), code: "unsolved" };
    }
    if (done === "gave-up")
      return {
        solved: false,
        ...now,
        reason: `the eyes could not read the ${now.kind}`,
        code: "unsolved",
      };
    if (done === "ticked") return { solved: true, ...now, rounds: round };
    await page.waitForTimeout(1_000);
  }
  return {
    solved: false,
    kind: last?.kind ?? null,
    vendor: last?.vendor ?? null,
    reason: `still there after ${rounds} rounds`,
    code: "unsolved",
  };
}

/** The answer to act on, and which answers match it (in the order given). */
export interface Vote<T> {
  chose: T | null;
  agrees: boolean[];
}

/** Every model looks at once; the vote picks the answer to act on. */
interface Panel {
  ask<T>(
    png: Buffer,
    question: string,
    read: (answer: string) => T | null,
    pick: (said: T[]) => Vote<T>,
  ): Promise<T | null>;
}

function panelOf(
  eyes: readonly Eyes[],
  lookMs: number,
  record: (look: Omit<Look, "kind" | "round">) => void,
): Panel {
  return {
    async ask(png, question, read, pick) {
      const answers = await Promise.all(
        eyes.map(async (e, i) => {
          const t0 = Date.now();
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const text = await Promise.race([
              e.look(png, question),
              new Promise<never>((_, no) => {
                timer = setTimeout(() => no(new Error(`no answer in ${lookMs} ms`)), lookMs);
              }),
            ]);
            return { eyes: e.name ?? `eyes ${i + 1}`, ms: Date.now() - t0, said: read(text) };
          } catch (err) {
            return {
              eyes: e.name ?? `eyes ${i + 1}`,
              ms: Date.now() - t0,
              said: null,
              error: err instanceof Error ? err.message.slice(0, 160) : String(err),
            };
          } finally {
            clearTimeout(timer);
          }
        }),
      );
      const said = answers.flatMap((a) => (a.said === null ? [] : [a.said]));
      // No model answered at all: the lead's error is the reason.
      if (!said.length && answers.every((a) => a.error)) {
        record({
          answers: answers.map((a) => ({ ...a, agreed: false })),
          chose: null,
          agree: 0,
          of: 0,
        });
        throw new Error(answers[0]?.error ?? "no eyes");
      }
      const { chose, agrees } = said.length ? pick(said) : { chose: null, agrees: [] };
      let j = 0;
      const marked = answers.map((a) => ({
        ...a,
        agreed: a.said === null ? false : (agrees[j++] ?? false),
      }));
      record({
        answers: marked,
        chose,
        agree: agrees.filter(Boolean).length,
        of: said.length,
      });
      return chose;
    },
  };
}

/** Each square kept by a majority of the answers; a tie goes to the lead's pick. */
export function voteSquares(said: number[][]): Vote<number[]> {
  const lead = said[0];
  if (!lead) return { chose: null, agrees: [] };
  const all = [...new Set(said.flat())].sort((a, b) => a - b);
  const chose = all.filter((n) => {
    const votes = said.filter((s) => s.includes(n)).length * 2;
    return votes > said.length || (votes === said.length && lead.includes(n));
  });
  const same = (s: number[]) => s.length === chose.length && s.every((n) => chose.includes(n));
  return { chose, agrees: said.map(same) };
}

/** The answer most others match; a tie goes to the earlier one (the lead first). */
export const mostAlike =
  <T>(alike: (a: T, b: T) => boolean) =>
  (said: T[]): Vote<T> => {
    let chose: T | null = null;
    let most = 0;
    for (const a of said) {
      const n = said.filter((b) => alike(a, b)).length;
      if (n > most) [chose, most] = [a, n];
    }
    return { chose, agrees: said.map((b) => chose !== null && alike(chose, b)) };
  };

type Step = "ticked" | "again" | "gave-up";

/** One human click on the box; ticked, or a challenge opened (the next round takes it). */
async function tick(
  page: Page,
  vendor: CaptchaVendor,
  hands: Hands,
  settleMs: number,
): Promise<Step> {
  if (vendor === "turnstile") {
    if (await shown(page, TURNSTILE.frame)) {
      const frame = await inside(page, TURNSTILE.frame, /challenges\.cloudflare\.com/);
      await hands.click(frame.locator(TURNSTILE.box).first(), T).catch(() => undefined);
    } else {
      // Shadow-rooted: the box sits at the widget's left edge, half way down.
      const box = await turnstileBox(page);
      const body = page.locator("body");
      const origin = await body.boundingBox().catch(() => null);
      if (box && origin) {
        await hands.think(page);
        const at = {
          x: box.x - origin.x + Math.min(32, box.width * 0.1),
          y: box.y - origin.y + box.height / 2,
        };
        await hands.click(body, { ...T, at }).catch(() => undefined);
      }
    }
    const until = Date.now() + settleMs * 2;
    let goneSince: number | null = null;
    while (Date.now() < until) {
      const token = await page
        .locator(TURNSTILE.response)
        .first()
        .inputValue()
        .catch(() => "");
      if (token) return "ticked";
      // Gone for good, not a reload between tries (Cloudflare's page re-renders it).
      if (await turnstileShown(page)) goneSince = null;
      else {
        goneSince ??= Date.now();
        if (Date.now() - goneSince >= 2_000) return "ticked";
      }
      await page.waitForTimeout(500);
    }
    return "again";
  }
  const parts = vendor === "hcaptcha" ? HCAPTCHA : RECAPTCHA;
  const frame = await inside(page, parts.anchor, parts.anchorUrl);
  await hands.think(page);
  await hands.click(frame.locator(parts.box), T);
  const until = Date.now() + settleMs;
  while (Date.now() < until) {
    if (await visible(frame.locator(parts.ticked))) return "ticked";
    if (await challengeOpen(page, parts)) return "again";
    await page.waitForTimeout(400);
  }
  return "again";
}

/** The squares the eyes name, as 1-based numbers left to right, top to bottom. */
export function parseSquares(answer: string, count: number): number[] | null {
  const m = /\{[\s\S]*\}/.exec(answer);
  if (!m) return null;
  try {
    const v = JSON.parse(m[0]) as { squares?: unknown };
    if (!Array.isArray(v.squares)) return null;
    return [...new Set(v.squares.map(Number))].filter(
      (n) => Number.isInteger(n) && n >= 1 && n <= count,
    );
  } catch {
    return null;
  }
}

/** What the challenge asks, on one line; "" when it says nothing. */
const promptOf = async (frame: Inside, prompt: string): Promise<string> =>
  (
    await frame
      .locator(prompt)
      .first()
      .innerText(T)
      .catch(() => "")
  )
    .replace(/\s+/g, " ")
    .trim();

/** After Verify: ticked once the challenge closes. */
async function settled(
  page: Page,
  parts: Parameters<typeof challengeOpen>[1],
  settleMs: number,
): Promise<Step> {
  const until = Date.now() + settleMs;
  while (Date.now() < until) {
    if (!(await challengeOpen(page, parts))) return "ticked";
    await page.waitForTimeout(500);
  }
  // Still open: a wrong pick or a fresh challenge; the next round looks again.
  return "again";
}

async function pickSquares(
  page: Page,
  vendor: CaptchaVendor,
  hands: Hands,
  panel: Panel,
  settleMs: number,
): Promise<Step> {
  const parts = vendor === "hcaptcha" ? HCAPTCHA : RECAPTCHA;
  const frame = await inside(page, parts.bframe, parts.bframeUrl);
  // reCAPTCHA fades new squares in where clicked ones were: look again until none is left.
  for (let look = 0; look < 4; look++) {
    const tiles = frame.locator(parts.tiles);
    const count = await tiles.count();
    if (!count && vendor === "hcaptcha") return canvasTask(page, frame, hands, panel, settleMs);
    if (!count) return "gave-up";
    const ask = await promptOf(frame, parts.prompt);
    const png = await takeShot(frame.locator(parts.challenge).first(), { ...T, type: "png" });
    const side = Math.round(Math.sqrt(count));
    const squares = await panel.ask(
      png,
      `A captcha: ${ask || "select the matching squares"}. The picture is a grid of ${count} squares (${side} by ${Math.ceil(count / side)}), numbered 1 to ${count} left to right, top to bottom. Which squares match? Reply {"squares":[numbers]}; [] when none do.`,
      (answer) => parseSquares(answer, count),
      voteSquares,
    );
    if (!squares) return "gave-up";
    for (const n of squares) {
      await hands.click(tiles.nth(n - 1), T);
      await page.waitForTimeout(250);
    }
    const dynamic = /none left|no more|once there are none/i.test(ask);
    if (!dynamic || !squares.length) break;
    await page.waitForTimeout(4_500); // the new squares fade in slowly
  }
  await hands.click(frame.locator(parts.verify).first(), T);
  return settled(page, parts, settleMs);
}

/** A canvas task's answer: points to click, one drag, or a fresh task. */
export type CanvasMove =
  | { clicks: { x: number; y: number }[] }
  | { drag: { from: { x: number; y: number }; to: { x: number; y: number } } }
  | { skip: true };

/** The eyes' reply in picture pixels, as CSS points inside a box `scale` times smaller; null when unreadable. */
export function parseCanvasMove(
  answer: string,
  scale: number,
  w: number,
  h: number,
): CanvasMove | null {
  const m = /\{[\s\S]*\}/.exec(answer);
  if (!m) return null;
  const point = (v: unknown) => {
    if (!Array.isArray(v) || v.length !== 2) return null;
    const [x, y] = v.map((n) => Number(n) / scale);
    if (x === undefined || y === undefined) return null;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > w || y > h) return null;
    return { x, y };
  };
  try {
    const v = JSON.parse(m[0]) as {
      clicks?: unknown;
      drag?: { from?: unknown; to?: unknown };
      skip?: unknown;
    };
    if (v.skip === true) return { skip: true };
    if (Array.isArray(v.clicks)) {
      const clicks = v.clicks.map(point);
      if (!clicks.length || clicks.some((c) => c === null)) return null;
      return { clicks: clicks as { x: number; y: number }[] };
    }
    if (v.drag) {
      const from = point(v.drag.from);
      const to = point(v.drag.to);
      return from && to ? { drag: { from, to } } : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** A PNG's width in pixels, from its header. */
const pngWidth = (png: Buffer) => png.readUInt32BE(16);

/**
 * hCaptcha's canvas task: the picture and its question to the eyes, their
 * clicks or drag by the hands, then Next/Verify. Unsure, or an answer that
 * does not parse: Skip (the same button before any move) for a fresh task.
 */
async function canvasTask(
  page: Page,
  frame: Inside,
  hands: Hands,
  panel: Panel,
  settleMs: number,
): Promise<Step> {
  const canvas = frame.locator("canvas").first();
  if (!(await visible(canvas))) return "gave-up";
  const box = await canvas.boundingBox(T);
  if (!box) return "gave-up";
  const ask = await promptOf(frame, HCAPTCHA.prompt);
  const png = await takeShot(canvas, { ...T, type: "png" });
  const scale = pngWidth(png) / box.width || 1;
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y) <= Math.max(box.width, box.height) * 0.08;
  const move = await panel.ask(
    png,
    `A captcha: ${ask || "solve the task in the picture"}. The picture is ${Math.round(box.width * scale)} by ${Math.round(box.height * scale)} pixels, x from the left, y from the top. Reply with pixel points in it: {"clicks":[[x,y],...]} for a task that says click or select; {"drag":{"from":[x,y],"to":[x,y]}} for one that says drag, move or place (from = the middle of the piece, to = the middle of where it goes); {"skip":true} when unsure.`,
    (answer) => parseCanvasMove(answer, scale, box.width, box.height),
    mostAlike<CanvasMove>((a, b) =>
      "skip" in a
        ? "skip" in b
        : "clicks" in a
          ? "clicks" in b &&
            a.clicks.length === b.clicks.length &&
            a.clicks.every((p, i) => near(p, b.clicks[i] as { x: number; y: number }))
          : "drag" in b && near(a.drag.from, b.drag.from) && near(a.drag.to, b.drag.to),
    ),
  );
  const submit = frame.locator(HCAPTCHA.verify).first();
  if (!move || "skip" in move) {
    await hands.click(submit, T); // reads "Skip" before any move
    await page.waitForTimeout(2_000);
    return "again";
  }
  if ("clicks" in move)
    for (const at of move.clicks) {
      await hands.click(canvas, { ...T, at });
      await page.waitForTimeout(300);
    }
  else await hands.drag(canvas, move.drag.from, move.drag.to, T);
  await page.waitForTimeout(500);
  await hands.click(submit, T);
  return settled(page, HCAPTCHA, settleMs);
}

async function readLetters(page: Page, hands: Hands, panel: Panel): Promise<Step> {
  const picture = await shown(page, GENERIC.picture);
  const input = await shown(page, GENERIC.input);
  if (!picture || !input) return "gave-up";
  const png = await takeShot(picture, { ...T, type: "png" });
  const text = await panel.ask(
    png,
    'A text captcha: the letters and digits in the picture, exactly as shown (case matters). Reply {"text":"..."}.',
    (answer) => /"text"\s*:\s*"([^"]{1,20})"/.exec(answer)?.[1]?.trim() || null,
    mostAlike<string>((a, b) => a === b),
  );
  if (!text) return "gave-up";
  await hands.type(input, text, T);
  // The form's own submit is the flow's to press: a text captcha is one field of it.
  return "ticked";
}

async function slide(page: Page, hands: Hands, panel: Panel, settleMs: number): Promise<Step> {
  const handle = await shown(page, GENERIC.slider);
  const puzzle = await shown(page, GENERIC.puzzle);
  if (!handle || !puzzle) return "gave-up";
  const box = await puzzle.boundingBox(T);
  const grip = await handle.boundingBox(T);
  if (!box || !grip) return "gave-up";
  const png = await takeShot(puzzle, { ...T, type: "png" });
  const px = await panel.ask(
    png,
    `A slider captcha ${Math.round(box.width)} pixels wide: a puzzle piece at the left must be dragged right into its gap. How many pixels right from where the piece is now does it go? Reply {"pixels":n}.`,
    (answer) => {
      const n = Number(/"pixels"\s*:\s*(-?\d+(?:\.\d+)?)/.exec(answer)?.[1]);
      return Number.isFinite(n) && n > 0 && n <= box.width ? n : null;
    },
    mostAlike<number>((a, b) => Math.abs(a - b) <= box.width * 0.04),
  );
  if (px === null) return "gave-up";
  const from = { x: grip.width / 2, y: grip.height / 2 };
  await hands.drag(handle, from, { x: from.x + px, y: from.y }, T);
  // A hidden handle is no proof: a "Retry" state or a fresh puzzle hides it too.
  // The next round looks again; solved only once the captcha stays gone.
  await page.waitForTimeout(settleMs / 4);
  return "again";
}

/** A canvas's pixels as `gap.ts` reads them. */
const pixels = (c: { width: number; height: number; rgba: string }): Pixels => ({
  width: c.width,
  height: c.height,
  data: Buffer.from(c.rgba, "base64"),
});

/**
 * DataDome's slider, from its own frame. `simple`: the handle goes onto the target box at the
 * end. `puzzle`: the gap is found in the canvases (`findGap`), and the handle travels what
 * moves the piece there. Then /captcha/check's mark: success is solved (the page then reloads
 * to its content and the frame goes; a challenge opened as the whole page stays); an error or
 * no mark is another round, a fresh puzzle. A slider already marked is never dragged again.
 */
async function dataDome(page: Page, hands: Hands, settleMs: number): Promise<Step> {
  const frame = await inside(page, DATADOME.frame, DATADOME.url);
  const root = frame.locator(DATADOME.root).first();
  const read = () => pageCall(root, "captcha.dataDomeState", undefined, T);
  // the canvases draw after the frame loads: wait for the piece
  let st = await read();
  for (let t = 0; st.mode === "puzzle" && !(st.bg && st.piece) && t < settleMs; t += 400) {
    await page.waitForTimeout(400);
    st = await read();
  }
  if (st.result === "success") return "ticked";
  if (st.result === "error") {
    await page.waitForTimeout(settleMs / 2);
    return "again";
  }
  if (st.retry) {
    // 60 s untouched: DataDome swaps the slider for a Retry link that loads a fresh puzzle
    await hands.click(frame.locator(DATADOME.retry).first(), T);
    await page.waitForTimeout(settleMs / 2);
    return "again";
  }
  let travel: number;
  if (st.mode === "simple") travel = (st.target ?? st.width - HANDLE + 5) + Math.random() * 2;
  else {
    const gap = st.bg && st.piece ? findGap(pixels(st.bg), pixels(st.piece)) : null;
    if (!gap) return "gave-up";
    travel = handleTravel(gap.x * st.scale, st.width);
  }
  const handle = frame.locator(DATADOME.handle).first();
  const grip = await handle.boundingBox(T);
  if (!grip) return "gave-up";
  await hands.think(page);
  // page px per frame px: the handle is HANDLE px wide in its frame
  await hands.slide(handle, travel * (grip.width / HANDLE), T);
  const until = Date.now() + settleMs;
  let result: "success" | "error" | null = null;
  while (Date.now() < until && !result) {
    await page.waitForTimeout(300);
    result = await read()
      .then((s) => s.result)
      .catch(() => null);
    if (!(await vendorFrame(page, DATADOME.frame, DATADOME.url))) return "ticked";
  }
  if (result !== "success") {
    // DataDome draws a fresh puzzle (or its ban page) after a miss
    await page.waitForTimeout(settleMs / 2);
    return "again";
  }
  // passed: the page reloads to its content once DataDome sets its cookie
  for (let t = 0; t < settleMs * 2; t += 500) {
    if (!(await vendorFrame(page, DATADOME.frame, DATADOME.url))) break;
    await page.waitForTimeout(500);
  }
  return "ticked";
}

/**
 * Press and hold: the pointer goes to the button, the button stays down until it
 * is gone or stops asking (the challenge's own "done"), then lets go. Too short a
 * hold and HUMAN asks again: the next round holds again.
 */
async function hold(page: Page, hands: Hands, settleMs: number): Promise<Step> {
  const button = await holdButton(page);
  if (!button) return "ticked";
  await hands.think(page);
  const box = await button.boundingBox(T);
  if (!box) return "gave-up";
  await page.mouse.move(
    box.x + box.width * (0.4 + Math.random() * 0.2),
    box.y + box.height * (0.4 + Math.random() * 0.2),
    { steps: 12 },
  );
  await page.mouse.down();
  const until = Date.now() + settleMs * 2;
  let released = false;
  while (Date.now() < until) {
    await page.waitForTimeout(500);
    if (!(await holdButton(page))) {
      released = true;
      break;
    }
  }
  // Released a beat after the challenge answers, as a thumb would.
  await page.waitForTimeout(300 + Math.random() * 400);
  await page.mouse.up();
  if (released) return "ticked";
  await page.waitForTimeout(2_000);
  return (await holdButton(page)) ? "again" : "ticked";
}
