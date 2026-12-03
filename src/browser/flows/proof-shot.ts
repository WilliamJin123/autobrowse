/**
 * Proof a comment is up (wren designs/2026-10-14-comment-proof.md): open its permalink, find it,
 * and screenshot it with the post's title, as a JPEG the caller keeps. Runs signed out on `web`
 * (`GET /proof/shot`); the same route on `reddit` and `linkedin` runs as the chosen account, to
 * show what only its author sees.
 *
 * Finding the comment: Reddit's `ref` (`t1_…`) is `#thing_t1_…` on old.reddit and
 * `shreddit-comment[thingid=t1_…]` on www; anything else (LinkedIn) by its words, the smallest
 * element holding the first words of `text`, widened to its comment box. Not found, the shot is
 * the top of the page: what a stranger sees there.
 */
import type { Page } from "playwright";
import { takeShot } from "../capture.js";
import { defineFlow, type FlowPage } from "../flow.js";
import { pageCall } from "../page-world.js";

const LAND_MS = 12_000;
const SETTLE_MS = 800;
/** A shot taller than this keeps the comment alone; the title still comes back as text. */
export const MAX_SHOT_H = 1_400;
const PAD = 8;
const QUALITY = 70;
/** The first words of a comment the page must hold to count as it. */
export const SNIPPET_CHARS = 80;
const WALL = /\/(login|authwall|checkpoint|signup)\b/i;

export interface ShotInput {
  url: string;
  /** The platform's id for the comment: Reddit's `t1_…`. */
  ref?: string;
  /** The comment's words, for a page with no id to find it by. */
  text?: string;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ProofShot {
  /** The comment was on the page. */
  found: boolean;
  /** Where the page landed (a redirect, a login wall). */
  url: string;
  title: string | null;
  /** What the found comment reads, cut to 500 chars. */
  text: string | null;
  /** The shot, base64 JPEG. */
  jpeg: string;
  width: number;
  height: number;
}

/** Whitespace folded, lowercased, cut: what a page's words are matched by. */
export const snippetOf = (text: string, n = SNIPPET_CHARS): string =>
  text.replace(/\s+/g, " ").trim().toLowerCase().slice(0, n).trim();

/**
 * The page area to keep: the title and the comment together when that fits `max`, else the
 * comment alone; padded, inside the page.
 */
export function clipOf(
  comment: Box,
  title: Box | null,
  page: { w: number; h: number },
  max = MAX_SHOT_H,
): Box {
  const both =
    title && title.h > 0
      ? {
          x: Math.min(title.x, comment.x),
          y: Math.min(title.y, comment.y),
          r: Math.max(title.x + title.w, comment.x + comment.w),
          b: Math.max(title.y + title.h, comment.y + comment.h),
        }
      : null;
  const one = {
    x: comment.x,
    y: comment.y,
    r: comment.x + comment.w,
    b: comment.y + Math.min(comment.h, max),
  };
  const pick = both && both.b - both.y <= max ? both : one;
  const x = Math.max(0, Math.floor(pick.x - PAD));
  const y = Math.max(0, Math.floor(pick.y - PAD));
  const r = Math.min(page.w, Math.ceil(pick.r + PAD));
  const b = Math.min(page.h, Math.ceil(pick.b + PAD));
  return { x, y, w: Math.max(1, r - x), h: Math.max(1, b - y) };
}

export interface Found {
  comment: Box | null;
  title: Box | null;
  titleText: string | null;
  text: string | null;
  page: { w: number; h: number };
}

/** The comment's and title's boxes on the page as it is now. */
export const findOn = (page: Page, ref: string | null, snippet: string | null): Promise<Found> =>
  pageCall(page, "proof.find", { ref, snippet });

async function find(fp: FlowPage, ref: string | null, snippet: string | null): Promise<Found> {
  const run = () => findOn(fp.page, ref, snippet);
  let found = await run();
  for (let t = 0; !found.comment && t < LAND_MS; t += SETTLE_MS) {
    await fp.wait(SETTLE_MS);
    found = await run();
  }
  return found;
}

export const proofShot = defineFlow<ShotInput, ProofShot>({
  site: "web",
  name: "proof-shot",
  strategies: ["ui"],
  offscreen: true,
  async run(fp, input) {
    const ref = input.ref?.trim() || null;
    const snippet = input.text ? snippetOf(input.text) || null : null;
    if (!ref && !snippet) throw new Error("proof-shot: give ref or text");
    await fp.open(input.url, { allowWall: true });
    const landed = fp.url();
    await fp.page.keyboard.press("Escape").catch(() => undefined);
    const found = WALL.test(new URL(landed).pathname)
      ? { comment: null, title: null, titleText: null, text: null, page: { w: 0, h: 0 } }
      : await find(fp, ref, snippet);
    await pageCall(fp.page, "proof.uncover").catch(() => undefined);
    const clip = found.comment ? clipOf(found.comment, found.title, found.page) : null;
    const shot = await (clip
      ? takeShot(fp.page, {
          type: "jpeg",
          quality: QUALITY,
          fullPage: true,
          clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h },
        })
      : takeShot(fp.page, { type: "jpeg", quality: QUALITY }));
    const view = fp.page.viewportSize();
    return {
      found: Boolean(found.comment),
      url: landed,
      title: found.titleText,
      text: found.text,
      jpeg: shot.toString("base64"),
      width: clip?.w ?? view?.width ?? 0,
      height: clip?.h ?? view?.height ?? 0,
    };
  },
});
