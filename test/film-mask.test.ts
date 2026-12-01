import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { filmContext, handsLog, missingNeeds } from "../src/browser/film.js";
import {
  drawboxes,
  type MaskSample,
  maskHit,
  maskPlan,
  maskTerms,
  redactEvents,
  typedRuns,
} from "../src/browser/film-mask.js";

const PHONE = "+1 (555) 010-0100";
const EMAIL = "Ada.Test@Example.com";
const STREET = "123 Main Street, Apt 4";

describe("the film mask's matching", () => {
  const terms = maskTerms([PHONE, EMAIL, STREET, " "]);

  it("terms: a phone as digits with and without its country code; an address also by number and street", () => {
    expect(terms.digits).toEqual(["15550100100", "5550100100"]);
    expect(terms.text).toEqual(["ada.test@example.com", "123 main street, apt 4", "123 main"]);
  });

  it("matches whatever the case, the spaces or the phone's format", () => {
    for (const s of [
      "Phone: 555.010.0100",
      "(555) 010-0100",
      "+15550100100",
      "010-0100 ext",
      "ADA.TEST@EXAMPLE.COM",
      "123  Main St",
    ])
      expect(maskHit(s, terms), s).toBe(true);
    for (const s of ["555-01", "Ada Test", "Seattle, WA", "2026-11-30", ""])
      expect(maskHit(s, terms), s).toBe(false);
  });

  it("typed runs: a focus, its keys, backspace honoured, a load ends it", () => {
    const box = { x: 1, y: 2, w: 3, h: 4 };
    const keys = (s: string, t: number) => [...s].map((key, i) => ({ kind: "key", t: t + i, key }));
    const runs = typedRuns([
      { kind: "focus", t: 10, box },
      ...keys("55x", 11),
      { kind: "key", t: 20, key: "Backspace" },
      ...keys("5", 21),
      { kind: "key", t: 22, key: "Tab" },
      { kind: "load", t: 30 },
      ...keys("lost", 31),
    ]);
    expect(runs).toEqual([{ t: 10, end: 30, box, text: "555" }]);
  });

  it("redacts keys and listed values from the pane's strings", () => {
    const out = redactEvents(
      [
        { kind: "key", t: 1, key: "5" },
        { kind: "key", t: 2, key: "Enter" },
        { kind: "load", t: 3, url: "https://x.test/?email=ada.test@example.com&q=1" },
        { kind: "step", t: 4, what: "call 555 010 0100" },
      ],
      terms,
    );
    expect(out).toEqual([
      { kind: "key", t: 1, key: "•" },
      { kind: "key", t: 2, key: "Enter" },
      { kind: "load", t: 3, url: "https://x.test/?email=•••&q=1" },
      { kind: "step", t: 4, what: "•••" },
    ]);
  });
});

describe("the film mask's plan", () => {
  const terms = maskTerms([PHONE]);
  const el = (id: string, hit: boolean, y = 10) => ({ id, hit, x: 10, y, w: 100, h: 20 });
  const base = { terms, start: 0, fps: 10, scale: 2, size: [1000, 1000] as [number, number] };

  it("an element that matched once is boxed in every frame it shows in, typing before it included", () => {
    const samples: MaskSample[] = [
      { t: 0, els: [], gaps: [] },
      { t: 1000, els: [el("a", false)], gaps: [] },
      { t: 2000, els: [el("a", true)], gaps: [] },
      { t: 3000, els: [], gaps: [] },
    ];
    const { segments, record } = maskPlan({
      ...base,
      samples,
      events: [],
      frames: [0, 1000, 2000, 3000],
      runs: [
        { i: 0, n: 10 },
        { i: 1, n: 10 },
        { i: 2, n: 10 },
        { i: 3, n: 10 },
      ],
    });
    // frame 0 takes the next sample (it may be held past it); frame 3 is past the field's life
    expect(segments).toEqual([{ x: 8, y: 8, w: 224, h: 64, t0: 0, t1: 3 }]);
    expect(record).toMatchObject({ boxes: 1, flagged: 1, gaps: 0, samples: 4 });
    expect(drawboxes(segments)).toBe(
      "drawbox=x=8:y=8:w=224:h=64:color=black:t=fill:enable='between(t,-0.0005,2.9995)'",
    );
  });

  it("a moved element is boxed over its path, clipped to where its frame shows", () => {
    const view = { x: 0, y: 0, w: 500, h: 500 };
    const { segments } = maskPlan({
      ...base,
      samples: [
        // a scroll: one field moves up, one comes in from below the view
        {
          t: 0,
          els: [
            { ...el("a", true, 300), clip: view },
            { ...el("b", true, 700), clip: view },
          ],
          gaps: [],
        },
        {
          t: 100,
          els: [
            { ...el("a", true, 200), clip: view },
            { ...el("b", true, 450), clip: view },
          ],
          gaps: [],
        },
      ],
      events: [],
      frames: [50],
      runs: [{ i: 0, n: 1 }],
    });
    expect(segments).toEqual([
      { x: 8, y: 388, w: 224, h: 264, t0: 0, t1: 0.1 },
      { x: 8, y: 888, w: 224, h: 112, t0: 0, t1: 0.1 },
    ]);
  });

  it("an element that comes between two samples, while its frame scrolls, is set back by the scroll", () => {
    const view = { x: 0, y: 0, w: 500, h: 500 };
    const { segments } = maskPlan({
      ...base,
      samples: [
        { t: 0, els: [], gaps: [], frames: { f1: { x: 0, y: -60, clip: view } } },
        {
          t: 100,
          els: [{ ...el("a", true, 200), clip: view, frame: "f1" }],
          gaps: [],
          frames: { f1: { x: 0, y: -100, clip: view } },
        },
      ],
      events: [],
      frames: [50],
      runs: [{ i: 0, n: 1 }],
    });
    // 200 now, 240 at the sample before: the path between
    expect(segments).toEqual([{ x: 8, y: 388, w: 224, h: 144, t0: 0, t1: 0.1 }]);
  });

  it("a frame it could not read is boxed whole", () => {
    const { segments, record } = maskPlan({
      ...base,
      samples: [{ t: 0, els: [], gaps: [{ x: 0, y: 0, w: 500, h: 500 }] }],
      events: [],
      frames: [0],
      runs: [{ i: 0, n: 5 }],
    });
    expect(segments).toEqual([{ x: 0, y: 0, w: 1000, h: 1000, t0: 0, t1: 0.5 }]);
    expect(record.gaps).toBe(1);
  });

  it("keys that spelled a value mark the field under their focus box: a remounted field too", () => {
    const focus = { x: 20, y: 15, w: 50, h: 10 };
    const keys = [..."5550100100"].map((key, i) => ({ kind: "key", t: 1010 + i, key }));
    const { segments, record } = maskPlan({
      ...base,
      samples: [
        { t: 1000, els: [el("old", false)], gaps: [] },
        { t: 1100, els: [el("new", false)], gaps: [] },
      ],
      events: [{ kind: "focus", t: 1005, box: focus }, ...keys],
      frames: [1000, 1100],
      runs: [
        { i: 0, n: 1 },
        { i: 1, n: 1 },
      ],
    });
    expect(record.flagged).toBe(2);
    expect(segments).toHaveLength(1);
  });

  it("boxes a frame whole when its view is odd or its samples saw another view", () => {
    const v: [number, number] = [500, 500];
    const samples: MaskSample[] = [
      { t: 0, els: [el("a", true)], gaps: [], view: v },
      { t: 1000, els: [el("a", true)], gaps: [], view: v },
      { t: 2000, els: [el("a", true)], gaps: [], view: [500, 2000] },
      { t: 3000, els: [el("a", true)], gaps: [], view: [500, 2000] },
      { t: 4000, els: [el("a", true)], gaps: [], view: v },
      { t: 5000, els: [el("a", true)], gaps: [], view: v },
    ];
    const { segments } = maskPlan({
      ...base,
      samples,
      events: [],
      frames: [0, 1000, 2500, 3500, 5000],
      view: v,
      views: [v, null, v, v, [500.4, 500]],
      runs: [0, 1, 2, 3, 4].map((i) => ({ i, n: 10 })),
    });
    const whole = { x: 0, y: 0, w: 1000, h: 1000 };
    const field = { x: 8, y: 8, w: 224, h: 64 };
    expect(segments).toEqual([
      { ...field, t0: 0, t1: 1 },
      // an odd frame (a full-page shot); one whose samples saw a taller view; one at 3.5 s, next to
      // the tall sample at 3 s
      { ...whole, t0: 1, t1: 4 },
      // a view off by a fraction is the same view
      { ...field, t0: 4, t1: 5 },
    ]);
  });

  it("typed keys with no field found keep their focus box until the next load", () => {
    const focus = { x: 20, y: 15, w: 50, h: 10 };
    const keys = [..."5550100100"].map((key, i) => ({ kind: "key", t: 1010 + i, key }));
    const { segments } = maskPlan({
      ...base,
      samples: [{ t: 0, els: [], gaps: [] }],
      events: [{ kind: "focus", t: 1005, box: focus }, ...keys, { kind: "load", t: 5000 }],
      frames: [0, 2000, 6000],
      runs: [
        { i: 0, n: 10 },
        { i: 1, n: 30 },
        { i: 2, n: 10 },
      ],
    });
    expect(segments).toEqual([{ x: 28, y: 18, w: 124, h: 44, t0: 1, t1: 4 }]);
  });
});

describe.skipIf(!!missingNeeds(["ffmpeg"]).length)("a masked film, frame by frame", () => {
  let browser: Browser;
  let outer: Server;
  let inner: Server;
  let base = "";
  let dir = "";
  // magenta only while a field holds a value, and on the review text
  const STYLE = "<style>input:not(:placeholder-shown),.v{background:#f0f;color:#f0f}</style>";
  const field = (id: string, x: number, y: number) =>
    `<input id=${id} placeholder=" " style="position:absolute;left:${x}px;top:${y}px;width:220px;height:30px;border:0">`;
  beforeAll(async () => {
    browser = await chromium.launch();
    dir = mkdtempSync(join(tmpdir(), "abw-mask-"));
    inner = createServer((_q, r) => {
      r.writeHead(200, { "content-type": "text/html" });
      r.end(`<body style=margin:0>${STYLE}${field("street", 10, 10)}`);
    });
    await new Promise<void>((ok) => inner.listen(0, "127.0.0.1", ok));
    const ip = (inner.address() as AddressInfo).port;
    outer = createServer((_q, r) => {
      r.writeHead(200, { "content-type": "text/html" });
      r.end(
        `<body style="margin:0;height:3000px">${STYLE}${field("phone", 20, 20)}${field("r1", 20, 80)}` +
          `<iframe id=same srcdoc='<body style=margin:0>${STYLE.replaceAll('"', "&quot;")}${field("email", 10, 10).replaceAll("'", "&#39;")}' style="position:absolute;left:300px;top:20px;width:300px;height:80px;border:0"></iframe>` +
          `<iframe src="http://127.0.0.1:${ip}/" style="position:absolute;left:300px;top:150px;width:300px;height:80px;border:0"></iframe>` +
          `<p id=review style="position:absolute;left:20px;top:300px;margin:0"></p>${field("scroll", 20, 450)}`,
      );
    });
    await new Promise<void>((ok) => outer.listen(0, "127.0.0.1", ok));
    base = `http://localhost:${(outer.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    await browser?.close();
    outer?.close();
    inner?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Every case in turn on one filmed page: each field typed key by key. */
  const run = async (take: string, mask?: string[]) => {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const film = await filmContext(context, {
      dir: take,
      size: { width: 800, height: 600 },
      ...(mask ? { mask } : {}),
    });
    const page = await context.newPage();
    await page.goto(base);
    // the hands' log: a focus box, then each key
    const type = async (
      p: Page,
      frame: ReturnType<Page["frames"]>[number],
      sel: string,
      text: string,
    ) => {
      const box = await frame.locator(sel).boundingBox();
      if (box)
        handsLog(p, {
          kind: "focus",
          t: Date.now(),
          box: { x: box.x, y: box.y, w: box.width, h: box.height },
        });
      await frame.locator(sel).focus();
      for (const ch of text) {
        handsLog(p, { kind: "key", t: Date.now(), key: ch });
        await p.keyboard.type(ch);
        await p.waitForTimeout(25);
      }
    };
    await page.waitForTimeout(300);
    await type(page, page.mainFrame(), "#phone", "(555) 010-0100");
    // a remount: the first field holds "555", a new one takes its place and the rest
    const box = await page.locator("#r1").boundingBox();
    if (box)
      handsLog(page, {
        kind: "focus",
        t: Date.now(),
        box: { x: box.x, y: box.y, w: box.width, h: box.height },
      });
    await page.locator("#r1").focus();
    for (const ch of "555") {
      handsLog(page, { kind: "key", t: Date.now(), key: ch });
      await page.keyboard.type(ch);
      await page.waitForTimeout(25);
    }
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const old = document.getElementById("r1") as HTMLInputElement;
      const next = old.cloneNode() as HTMLInputElement;
      next.id = "r2";
      next.value = old.value;
      old.replaceWith(next);
      next.focus();
    });
    for (const ch of "0100100") {
      handsLog(page, { kind: "key", t: Date.now(), key: ch });
      await page.keyboard.type(ch);
      await page.waitForTimeout(25);
    }
    const same = page.frames().find((f) => f.url() === "about:srcdoc");
    const cross = page.frames().find((f) => f.url().includes("127.0.0.1"));
    if (!same || !cross) throw new Error("no iframes");
    await type(page, same, "#email", "ada.test@example.com");
    await type(page, cross, "#street", "123 Main St");
    await page.evaluate(() => {
      const p = document.getElementById("review") as HTMLElement;
      p.innerHTML = "Email: <span class=v>ada.test@example.com</span>";
    });
    await page.waitForTimeout(300);
    // a scroll while typing
    await page.locator("#scroll").focus();
    await Promise.all([
      (async () => {
        for (const ch of "ada.test@example.com") {
          await page.keyboard.type(ch);
          await page.waitForTimeout(20);
        }
      })(),
      (async () => {
        for (let i = 0; i < 8; i++) {
          await page.mouse.wheel(0, 40);
          await page.waitForTimeout(50);
        }
      })(),
    ]);
    await page.waitForTimeout(400);
    // a headed full-page shot stretches the view: a few tall frames come last (WA-1489)
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 800,
      height: 1800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.mouse.wheel(0, 20);
    await page.waitForTimeout(400);
    await film.stop();
    await context.close();
    return JSON.parse(readFileSync(join(take, "web-1.json"), "utf8"));
  };

  /** Frames (and sheets) with more than a few magenta px. */
  const magenta = (file: string): number => {
    const probe = execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      file,
    ])
      .toString()
      .trim()
      .split(",")
      .map(Number);
    const [w, h] = probe as [number, number];
    const raw = execFileSync(
      "ffmpeg",
      ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      {
        maxBuffer: 1 << 30,
      },
    );
    let bad = 0;
    for (let f = 0; f < raw.length; f += w * h * 3) {
      let n = 0;
      for (let i = f; i < f + w * h * 3; i += 3)
        if ((raw[i] as number) > 190 && (raw[i + 1] as number) < 80 && (raw[i + 2] as number) > 190)
          n++;
      if (n > 20) bad++;
    }
    return bad;
  };

  it("no frame and no contact sheet shows a value; the control without a mask shows them", async () => {
    const take = join(dir, "masked");
    const pane = await run(take, [PHONE, EMAIL, STREET]);
    expect(pane.mask).toMatchObject({ values: 3, gaps: 0 });
    expect(pane.size).toEqual([800, 600]);
    expect(pane.mask.flagged).toBeGreaterThanOrEqual(6);
    expect(
      pane.events.filter((e: { kind: string; key?: string }) => e.kind === "key" && e.key !== "•"),
    ).toEqual([]);
    expect(magenta(join(take, "web-1.mp4"))).toBe(0);
    for (const s of pane.sheets ?? []) expect(magenta(join(take, s)), s).toBe(0);
    // no raw frame outlives the encode
    expect(readdirSync(take).filter((f) => f.startsWith("."))).toEqual([]);

    const control = join(dir, "control");
    const plain = await run(control);
    expect(plain.mask).toBeUndefined();
    expect(magenta(join(control, "web-1.mp4"))).toBeGreaterThan(10);
  }, 120_000);
});
