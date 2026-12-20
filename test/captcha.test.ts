import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import {
  type Eyes,
  findCaptcha,
  mostAlike,
  parseCanvasMove,
  parseSquares,
  solveCaptcha,
  voteSquares,
} from "../src/browser/captcha/index.js";
import type { Hands } from "../src/browser/human/index.js";

/** A page (its main frame, or a frame inside it) where only selectors containing one of `shown` are visible. */
function pageShowing(...shown: string[]): Page {
  const loc = (sel: string) => ({
    first: () => ({
      isVisible: async () => shown.some((s) => sel.includes(s)),
      contentFrame: () => ({ locator: () => ({}) }),
    }),
  });
  const frame = { url: () => "https://example.com/", locator: loc };
  return {
    locator: loc,
    frames: () => [frame],
    waitForTimeout: async () => undefined,
  } as unknown as Page;
}
const hands = {} as Hands;

describe("captcha", () => {
  it("reads the squares the eyes name, in range, once each", () => {
    expect(parseSquares('sure: {"squares":[1, 3, 3, "5", 12]}', 9)).toEqual([1, 3, 5]);
    expect(parseSquares('{"squares":[]}', 9)).toEqual([]);
    expect(parseSquares("no idea", 9)).toBeNull();
    expect(parseSquares('{"tiles":[1]}', 9)).toBeNull();
  });

  it("finds Turnstile in a closed shadow root by the frame list", async () => {
    const frame = {
      url: () => "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x",
      locator: pageShowing().locator,
      frameElement: async () => ({
        boundingBox: async () => ({ x: 192, y: 304, width: 300, height: 65 }),
      }),
    };
    const page = { ...pageShowing(), frames: () => [frame] } as unknown as Page;
    expect(await findCaptcha(page)).toEqual({ kind: "checkbox", vendor: "turnstile" });
  });

  it("finds a widget nested in another site's iframe", async () => {
    const outer = { url: () => "https://www.facebook.com/", locator: pageShowing().locator };
    const nested = {
      url: () => "https://www.fbsbx.com/captcha/recaptcha/iframe/",
      locator: pageShowing("recaptcha/enterprise/anchor").locator,
    };
    const page = { ...pageShowing(), frames: () => [outer, nested] } as unknown as Page;
    expect(await findCaptcha(page)).toEqual({ kind: "checkbox", vendor: "recaptcha" });
  });

  it("finds hCaptcha's enterprise challenge by the frame list when no selector reaches it", async () => {
    const challenge = {
      url: () =>
        "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=challenge&id=x",
      locator: pageShowing().locator,
      frameElement: async () => ({
        boundingBox: async () => ({ x: 10, y: 20, width: 280, height: 420 }),
        isVisible: async () => true,
      }),
    };
    const page = { ...pageShowing(), frames: () => [pageShowing().frames()[0], challenge] };
    expect(await findCaptcha(page as unknown as Page)).toEqual({
      kind: "grid",
      vendor: "hcaptcha",
    });
    const hidden = {
      ...challenge,
      frameElement: async () => ({
        boundingBox: async () => ({ x: 10, y: 20, width: 280, height: 420 }),
        isVisible: async () => false,
      }),
    };
    expect(await findCaptcha({ ...page, frames: () => [hidden] } as unknown as Page)).toBeNull();
  });

  it("an open challenge is what is asked, before its checkbox", async () => {
    expect(
      await findCaptcha(pageShowing("recaptcha/api2/bframe", "recaptcha/api2/anchor")),
    ).toEqual({ kind: "grid", vendor: "recaptcha" });
    expect(await findCaptcha(pageShowing("challenges.cloudflare.com"))).toEqual({
      kind: "checkbox",
      vendor: "turnstile",
    });
    expect(await findCaptcha(pageShowing())).toBeNull();
  });

  it("without eyes a picture captcha is a person's; no captcha is not solved", async () => {
    const grid = await solveCaptcha(pageShowing("hcaptcha.com"), { hands, settleMs: 1 });
    expect(grid).toMatchObject({ solved: false, kind: "grid", vendor: "hcaptcha" });
    expect(grid.solved ? "" : grid.reason).toMatch(/needs eyes/);
    expect(await solveCaptcha(pageShowing(), { hands })).toMatchObject({
      solved: false,
      reason: "no captcha on the page",
    });
  });

  it("a challenge that vanishes between puzzles is not solved", async () => {
    // Checkbox, then nothing for a moment, then hCaptcha's next puzzle.
    let state: "checkbox" | "between" | "puzzle" = "checkbox";
    const shows = { checkbox: "frame=checkbox", between: "none", puzzle: "frame=challenge" };
    const unticked = { first: () => ({ isVisible: async () => false }) };
    const page = {
      ...pageShowing(),
      locator: (sel: string) => ({
        first: () => ({
          isVisible: async () => sel.includes("hcaptcha") && sel.includes(shows[state]),
          contentFrame: () => ({ locator: () => unticked }),
        }),
      }),
      frames: () => [
        { url: () => "https://example.com/", locator: (sel: string) => page.locator(sel) },
      ],
      // The next puzzle shows only while the solver checks that the challenge stayed gone.
      waitForTimeout: async (ms: number) => {
        if (ms === 7 && state === "between") state = "puzzle";
      },
    } as unknown as Page;
    const clicky = {
      think: async () => undefined,
      click: async () => {
        state = "between";
      },
    } as unknown as Hands;
    expect(await solveCaptcha(page, { hands: clicky, settleMs: 1, goneMs: 7 })).toMatchObject({
      solved: false,
      kind: "grid",
      vendor: "hcaptcha",
    });
  });

  it("DataDome's slider is found and needs no eyes: the eyes never look", async () => {
    let looked = 0;
    const eyes: Eyes = {
      look: async () => {
        looked++;
        return '{"pixels":222}';
      },
    };
    const page = pageShowing("captcha-delivery.com/captcha");
    expect(await findCaptcha(page)).toEqual({ kind: "slider", vendor: "datadome" });
    // no eyes is no reason to stop: it is solved from its own frame (this fake has none: unsolved)
    const got = await solveCaptcha(page, { hands });
    expect(got).toMatchObject({ solved: false, kind: "slider", vendor: "datadome" });
    expect(got).not.toMatchObject({ code: "no-eyes" });
    await solveCaptcha(page, { hands, eyes });
    expect(looked).toBe(0);
  });

  it("DataDome's ban page (t=bv) is banned: a new IP, no drag", async () => {
    let drags = 0;
    const ban = "https://geo.captcha-delivery.com/captcha/?initialCid=x&cid=y&t=bv&referer=z";
    const loc = (sel: string) => ({
      first: () => ({
        isVisible: async () => sel.includes("captcha-delivery.com/captcha"),
        contentFrame: () => ({ locator: () => ({}) }),
      }),
    });
    const page = {
      locator: loc,
      frames: () => [
        { url: () => "https://jobs.example.com/apply", locator: loc },
        { url: () => ban, locator: loc },
      ],
      waitForTimeout: async () => undefined,
    } as unknown as Page;
    const slider = {
      slide: async () => {
        drags++;
      },
    } as unknown as Hands;
    expect(await solveCaptcha(page, { hands: slider })).toMatchObject({
      solved: false,
      vendor: "datadome",
      code: "banned",
    });
    expect(drags).toBe(0);
  });

  it("a slider whose handle hides after the drag (a Retry, a fresh puzzle) is not solved", async () => {
    // 12-12..12-15: the handle hid after every drag, so each wrong answer read as solved.
    let state: "puzzle" | "retry" = "puzzle";
    let drags = 0;
    const page = {
      frames: () => [frame],
      waitForTimeout: async () => {
        state = "puzzle";
      },
    } as unknown as Page;
    const frame = {
      url: () => "https://example.com/",
      locator: (sel: string) => ({
        first: () => ({
          isVisible: async () => state === "puzzle" && /\[(class|id)\*="captcha" i\]/.test(sel),
          boundingBox: async () => ({ x: 0, y: 0, width: 300, height: 200 }),
          screenshot: async () => Buffer.from("png"),
          page: () => page,
        }),
      }),
    };
    const eyes: Eyes = { look: async () => '{"pixels":222}' };
    const dragger = {
      drag: async () => {
        drags++;
        state = "retry";
      },
    } as unknown as Hands;
    const got = await solveCaptcha(page, { hands: dragger, eyes, rounds: 3, settleMs: 4 });
    expect(got).toMatchObject({ solved: false, kind: "slider", vendor: "generic" });
    expect(drags).toBe(3);
  });

  it("a hand or eye that throws comes back as the reason, not a crash", async () => {
    const page = pageShowing("recaptcha/api2/anchor");
    const clumsy = {
      think: async () => undefined,
      click: async () => {
        throw new Error("the box moved\nstack");
      },
    } as unknown as Hands;
    expect(await solveCaptcha(page, { hands: clumsy })).toEqual({
      solved: false,
      kind: "checkbox",
      vendor: "recaptcha",
      reason: "the box moved",
      code: "unsolved",
    });
  });
});

describe("parseCanvasMove", () => {
  it("reads clicks and drags in picture pixels as CSS points", () => {
    expect(parseCanvasMove('{"clicks":[[100,40],[20,20]]}', 2, 200, 200)).toEqual({
      clicks: [
        { x: 50, y: 20 },
        { x: 10, y: 10 },
      ],
    });
    expect(parseCanvasMove('ok {"drag":{"from":[10,10],"to":[300,200]}}', 2, 200, 200)).toEqual({
      drag: { from: { x: 5, y: 5 }, to: { x: 150, y: 100 } },
    });
  });
  it("skips when unsure, refuses points outside the picture or nonsense", () => {
    expect(parseCanvasMove('{"skip":true}', 1, 100, 100)).toEqual({ skip: true });
    expect(parseCanvasMove('{"clicks":[[500,5]]}', 1, 100, 100)).toBeNull();
    expect(parseCanvasMove('{"clicks":[]}', 1, 100, 100)).toBeNull();
    expect(parseCanvasMove("no idea", 1, 100, 100)).toBeNull();
  });

  it("a panel keeps each square most answers name; a tie goes to the lead", () => {
    expect(voteSquares([[1, 2], [2, 3], [2]])).toEqual({
      chose: [2],
      agrees: [false, false, true],
    });
    expect(voteSquares([[1, 4], [4]])).toEqual({ chose: [1, 4], agrees: [true, false] });
    expect(voteSquares([])).toEqual({ chose: null, agrees: [] });
    const near = mostAlike<number>((a, b) => Math.abs(a - b) <= 5);
    expect(near([100, 180, 182])).toEqual({ chose: 180, agrees: [false, true, true] });
  });

  it("a text captcha goes by the panel's vote, every look kept", async () => {
    const shows = ['img[src*="captcha" i]', 'input[name*="captcha" i]'];
    const loc = (sel: string) => ({
      first: () => ({
        isVisible: async () => shows.some((s) => sel.includes(s)),
        screenshot: async () => Buffer.from("png"),
        // takeShot gates by the element's page
        page: () => page,
      }),
    });
    const page = {
      locator: loc,
      frames: () => [{ url: () => "https://example.com/", locator: loc }],
      waitForTimeout: async () => undefined,
    } as unknown as Page;
    const typed: string[] = [];
    const panelHands = {
      type: async (_: unknown, text: string) => typed.push(text),
    } as unknown as Hands;
    const eye = (name: string, text: string | Error): Eyes => ({
      name,
      look: async () => {
        if (text instanceof Error) throw text;
        return JSON.stringify({ text });
      },
    });
    const got = await solveCaptcha(page, {
      hands: panelHands,
      eyes: [eye("lead", "XY99"), eye("b", "AB12"), eye("c", "AB12"), eye("d", new Error("429"))],
    });
    expect(got).toMatchObject({ solved: true, kind: "text" });
    expect(typed).toEqual(["AB12"]);
    const look = got.looks?.[0];
    expect(look).toMatchObject({ kind: "text", round: 1, chose: "AB12", agree: 2, of: 3 });
    expect(look?.answers.map((a) => [a.eyes, a.agreed])).toEqual([
      ["lead", false],
      ["b", true],
      ["c", true],
      ["d", false],
    ]);
    expect(look?.answers[3]?.error).toBe("429");
  });
});
