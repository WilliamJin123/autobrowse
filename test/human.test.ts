import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "playwright";
import { describe, expect, it } from "vitest";
import { seedOf } from "../src/browser/flow.js";
import { drawMs, freshSeed, seeded as mulberry } from "../src/browser/human/draw.js";
import {
  aimPoint,
  BACKSPACE,
  brisk,
  CALM_PACE,
  FILM_PACE,
  type HandEvent,
  HUMAN_PACE,
  handsFor,
  instantHands,
  mousePath,
  PACE_MAX,
  PACE_MIN,
  paced,
  paceOf,
  restAt,
  scrollPlan,
  setPace,
  tremor,
  typingPlan,
  wanderPath,
} from "../src/browser/human/index.js";

/** A fixed, repeatable random source. */
function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe("package root", () => {
  it("exports brisk and the paces, so a caller sets RunnerOptions.pace without a dist path", async () => {
    const root = await import("../src/index.js");
    const human = await import("../src/browser/human/index.js");
    expect(root.brisk).toBe(human.brisk);
    expect(root.HUMAN_PACE).toBe(human.HUMAN_PACE);
    expect(root.FILM_PACE).toBe(human.FILM_PACE);
    expect(root.setPace).toBe(human.setPace);
    expect(root.paceOf).toBe(human.paceOf);
  });
});

describe("a run's speed (WA-1503)", () => {
  const fakeContext = () => ({}) as import("playwright").BrowserContext;
  const pageIn = (context: import("playwright").BrowserContext, waits: number[]) =>
    ({
      context: () => context,
      waitForTimeout: async (ms: number) => void waits.push(ms),
    }) as unknown as Page;

  it("paced: k times shorter ranges; key holds keep the base floor when faster, grow when slower", () => {
    expect(paced(HUMAN_PACE, 1)).toBe(HUMAN_PACE);
    const fast = paced(HUMAN_PACE, 2);
    expect(fast.think).toEqual(brisk(HUMAN_PACE, 2).think);
    expect(fast.mouse.reach).toEqual(brisk(HUMAN_PACE, 2).mouse.reach);
    expect(fast.typing.hold).toEqual(HUMAN_PACE.typing.hold);
    expect(fast.typing.typo).toBe(HUMAN_PACE.typing.typo);
    const slow = paced(HUMAN_PACE, 0.5);
    expect(slow.typing.hold).toEqual([130, 190]);
    expect(slow.think[1]).toBe(HUMAN_PACE.think[1] * 2);
  });

  it("setPace: per context, snapped to 0.25× steps, clamped to 0.25×..4×; null or 1 clears it", () => {
    const a = fakeContext();
    const b = fakeContext();
    const pa = pageIn(a, []);
    expect(paceOf(pa)).toBe(1);
    setPace(a, 2);
    expect(paceOf(pa)).toBe(2);
    expect(paceOf(pageIn(b, []))).toBe(1);
    setPace(a, 50);
    expect(paceOf(pa)).toBe(PACE_MAX);
    setPace(a, 0.01);
    expect(paceOf(pa)).toBe(PACE_MIN);
    // a caller's 1.3 is the 1.25 step; 1.1 rounds to the base pace
    setPace(a, 1.3);
    expect(paceOf(pa)).toBe(1.25);
    setPace(a, 1.1);
    expect(paceOf(pa)).toBe(1);
    setPace(a, Number.NaN);
    expect(paceOf(pa)).toBe(1);
    setPace(a, 4);
    setPace(a, null);
    expect(paceOf(pa)).toBe(1);
  });

  it("hands read the speed on each act: a change mid-run applies to the next act", async () => {
    const neat = { ...HUMAN_PACE, drift: 0, think: [800, 800] as [number, number] };
    const ctx = fakeContext();
    const waits: number[] = [];
    const page = pageIn(ctx, waits);
    const hands = handsFor(neat, seeded());
    await hands.think(page);
    setPace(ctx, 4);
    await hands.think(page);
    setPace(ctx, 0.5);
    await hands.think(page);
    expect(waits).toEqual([800, 200, 1600]);
  });
});

describe("draws", () => {
  it("stay inside their range, mostly low", () => {
    for (const r of [0, 0.25, 0.5, 0.99]) {
      const ms = drawMs(HUMAN_PACE.think, () => r);
      expect(ms).toBeGreaterThanOrEqual(HUMAN_PACE.think[0]);
      expect(ms).toBeLessThanOrEqual(HUMAN_PACE.think[1]);
    }
    expect(drawMs([100, 1000], () => 0.5)).toBe(316);
  });
});

/** What a field holds after the keys: Backspace takes the last character off. */
const typedOut = (keys: { ch: string }[]) =>
  keys
    .reduce<string[]>((out, k) => {
      if (k.ch === BACKSPACE) out.pop();
      else out.push(k.ch);
      return out;
    }, [])
    .join("");

describe("typing plan", () => {
  const text = "hello there, this is William. Nothing else.";
  const plan = typingPlan(text, HUMAN_PACE.typing, seeded());

  it("types every character, in order, each held a moment", () => {
    expect(typedOut(plan)).toBe(text);
    for (const k of plan) {
      expect(k.hold).toBeGreaterThanOrEqual(HUMAN_PACE.typing.hold[0]);
      expect(k.hold).toBeLessThanOrEqual(HUMAN_PACE.typing.hold[1]);
    }
    expect(plan.at(-1)?.after).toBe(0);
  });

  it("is never one steady rate: runs, beats after punctuation", () => {
    const gaps = plan.slice(0, -1).map((k) => k.after);
    expect(new Set(gaps).size).toBeGreaterThan(gaps.length / 2);
    const comma = plan.findIndex((k) => k.ch === ",");
    expect(plan[comma]?.after).toBeGreaterThanOrEqual(HUMAN_PACE.typing.beat[0]);
  });

  it("is the same plan for the same random source", () => {
    expect(typingPlan(text, HUMAN_PACE.typing, seeded())).toEqual(plan);
  });

  it("slips onto a neighbouring key, runs on, and backs it all out", () => {
    const sloppy = { ...HUMAN_PACE.typing, typo: 1, typoRun: [3, 3] as [number, number] };
    const r = seeded();
    for (const t of ["William", "the quick brown fox", "Hi, Sam."]) {
      const keys = typingPlan(t, sloppy, r);
      expect(typedOut(keys)).toBe(t);
      expect(keys.some((k) => k.ch === BACKSPACE)).toBe(true);
    }
    // A slip of several keys: three typed, three erased, then the right one.
    const keys = typingPlan("word", sloppy, seeded());
    expect(keys.slice(3, 6).map((k) => k.ch)).toEqual([BACKSPACE, BACKSPACE, BACKSPACE]);
    expect(keys[0]?.ch).not.toBe("w");
    expect(keys[2]?.after).toBeGreaterThanOrEqual(HUMAN_PACE.typing.notice[0]);
    expect(keys[6]?.ch).toBe("w");
  });

  it("never slips on digits or symbols, nor past the end of a word", () => {
    const sloppy = { ...HUMAN_PACE.typing, typo: 1, typoRun: [3, 3] as [number, number] };
    expect(typingPlan("123-456", sloppy, seeded()).some((k) => k.ch === BACKSPACE)).toBe(false);
    // "a b": the slip on "a" cannot run on into the space.
    const keys = typingPlan("a b", sloppy, seeded());
    expect(keys.slice(0, 2).map((k) => k.ch)).toEqual([keys[0]?.ch, BACKSPACE]);
    expect(typedOut(keys)).toBe("a b");
  });

  it("counts an emoji as one keystroke", () => {
    expect(typingPlan("a👍b", HUMAN_PACE.typing, seeded()).map((k) => k.ch)).toEqual([
      "a",
      "👍",
      "b",
    ]);
  });
});

describe("mouse path", () => {
  const from = { x: 100, y: 100 };
  const to = { x: 900, y: 500 };

  it("ends exactly on the aim, curved and eased on the way", () => {
    const path = mousePath(from, to, 40, { ...HUMAN_PACE.mouse, hesitate: 0 }, seeded());
    expect(path.at(-1)).toMatchObject(to);
    // Not a straight line: some point sits off the chord.
    const off = path.map((p) =>
      Math.abs((p.x - from.x) * (to.y - from.y) - (p.y - from.y) * (to.x - from.x)),
    );
    expect(Math.max(...off)).toBeGreaterThan(0);
    // Slow at the ends, fast in the middle.
    const step = (i: number) => {
      const a = path[i - 1] ?? from;
      const b = path[i] ?? from;
      return Math.hypot(b.x - a.x, b.y - a.y);
    };
    expect(step(Math.floor(path.length / 2))).toBeGreaterThan(step(1));
  });

  it("takes longer to reach far than near (Fitts)", () => {
    const time = (t: { x: number; y: number }) =>
      mousePath(from, t, 40, { ...HUMAN_PACE.mouse, overshoot: 0 }, () => 0.5).reduce(
        (n, s) => n + s.after,
        0,
      );
    expect(time({ x: 1200, y: 800 })).toBeGreaterThan(time({ x: 140, y: 110 }));
  });

  it("sometimes overshoots a long reach and comes back", () => {
    const path = mousePath(from, to, 40, { ...HUMAN_PACE.mouse, overshoot: 1 }, seeded());
    expect(Math.max(...path.map((p) => p.x))).toBeGreaterThan(to.x);
    expect(path.at(-1)).toMatchObject(to);
  });

  it("sometimes stops part way, rests, and goes on", () => {
    const path = mousePath(
      from,
      to,
      40,
      { ...HUMAN_PACE.mouse, overshoot: 0, hesitate: 1 },
      seeded(),
    );
    expect(path.at(-1)).toMatchObject(to);
    // A run of tiny moves in the middle: the hand resting, not frozen, not travelling.
    const still = path.filter((p, i) => {
      const a = path[i - 1];
      return a && Math.hypot(p.x - a.x, p.y - a.y) < 3 && p.after > 14;
    });
    expect(still.length).toBeGreaterThan(0);
    const reach = mousePath(
      from,
      to,
      40,
      { ...HUMAN_PACE.mouse, overshoot: 0, hesitate: 0 },
      seeded(),
    );
    const time = (p: { after: number }[]) => p.reduce((n, s) => n + s.after, 0);
    expect(time(path)).toBeGreaterThan(time(reach) + HUMAN_PACE.mouse.hesitateMs[0]);
  });

  it("aims inside the control, near its middle", () => {
    const box = { x: 10, y: 20, width: 200, height: 40 };
    const r = seeded();
    for (let i = 0; i < 50; i++) {
      const p = aimPoint(box, r);
      expect(p.x).toBeGreaterThanOrEqual(box.x + box.width * 0.15);
      expect(p.x).toBeLessThanOrEqual(box.x + box.width * 0.85);
      expect(p.y).toBeGreaterThanOrEqual(box.y + box.height * 0.15);
      expect(p.y).toBeLessThanOrEqual(box.y + box.height * 0.85);
    }
  });
});

describe("idle hand", () => {
  it("trembles smoothly: neighbouring frames move together, never a jump", () => {
    const w = tremor(0.8, seeded());
    for (let ms = 0; ms < 1000; ms += 14) {
      const a = w(ms);
      const b = w(ms + 14);
      expect(Math.hypot(a.x, a.y)).toBeLessThan(2);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(1);
    }
  });

  it("rests with a pixel or so of drift, and ends back on the spot", () => {
    const at = { x: 300, y: 200 };
    const steps = restAt(at, 600, HUMAN_PACE.mouse, seeded());
    expect(steps.reduce((n, s) => n + s.after, 0)).toBe(600);
    expect(steps.length).toBeGreaterThan(2);
    for (const p of steps) expect(Math.hypot(p.x - at.x, p.y - at.y)).toBeLessThan(2);
    expect(steps.at(-1)).toEqual({ ...at, after: 0 });
    expect(restAt(at, 0, HUMAN_PACE.mouse, seeded())).toEqual([]);
  });

  it("wanders to a few stops inside the page, resting at each", () => {
    const view = { width: 1280, height: 800 };
    const path = wanderPath(
      { x: 600, y: 400 },
      view,
      { ...HUMAN_PACE.mouse, wanderStops: [3, 3] },
      seeded(),
    );
    for (const p of path) {
      expect(p.x).toBeGreaterThan(-10);
      expect(p.x).toBeLessThan(view.width + 10);
    }
    // A rest ends back on its stop with no wait; three stops, three rests.
    const rests = path.filter((p, i) => p.after === 0 && i > 0);
    expect(rests.length).toBeGreaterThanOrEqual(3);
  });
});

describe("scroll plan", () => {
  const S = HUMAN_PACE.scroll;
  const net = (plan: { dy: number }[]) => plan.reduce((n, s) => n + s.dy, 0);
  const wheel = { device: "wheel", reading: false } as const;

  it("wheel: notches that land within a notch of the ask, with looks between flicks", () => {
    const plan = scrollPlan(1500, { ...S, overOdds: 0 }, seeded(), wheel);
    expect(Math.abs(net(plan) - 1500)).toBeLessThan(S.notch[1]);
    expect(Math.max(...plan.map((s) => Math.abs(s.dy)))).toBeLessThanOrEqual(S.notch[1]);
    expect(plan.some((s) => s.after >= S.look[0])).toBe(true);
    expect(scrollPlan(-300, S, seeded(), wheel).every((s) => s.dy < 0)).toBe(true);
  });

  it("reading looks back up now and then, and still lands within a notch", () => {
    // backs break `every dy > 0` on purpose: a reader rereads a line
    for (const seed of [1, 2, 3, 4, 5]) {
      const plan = scrollPlan(3000, { ...S, backOdds: 1, overOdds: 0 }, seeded(seed), {
        device: "wheel",
        reading: true,
      });
      expect(plan.some((s) => s.dy < 0)).toBe(true);
      expect(Math.abs(net(plan) - 3000)).toBeLessThan(S.notch[1]);
    }
  });

  it("a long move may carry past and come back", () => {
    const plan = scrollPlan(2400, { ...S, overOdds: 1 }, seeded(), wheel);
    let at = 0;
    let most = 0;
    for (const s of plan) {
      at += s.dy;
      most = Math.max(most, at);
    }
    expect(most).toBeGreaterThan(2400);
    expect(Math.abs(net(plan) - 2400)).toBeLessThan(S.notch[1]);
  });

  it("ends and lands within a notch for any seed, device and read, at default odds", () => {
    for (let seed = 1; seed <= 200; seed++)
      for (const device of ["wheel", "trackpad"] as const)
        for (const reading of [false, true])
          for (const dy of [137, -900, 4200]) {
            const plan = scrollPlan(dy, S, seeded(seed), { device, reading });
            expect(plan.length).toBeLessThan(2000);
            expect(Math.abs(net(plan) - dy)).toBeLessThan(S.notch[1]);
          }
  });

  it("ends when the swipes leave a part of a pixel", () => {
    // 894 of 894.23 px in one swipe: the 0.23 left rounded to no move, for ever (Zions 12-24)
    const plan = scrollPlan(-894.2271455917507, { ...S, swipe: [894, 894] }, seeded(), {
      device: "trackpad",
      reading: false,
    });
    expect(net(plan)).toBe(-894);
  });

  it("trackpad: a swipe rises for a few frames, then fades, with a little drift", () => {
    const plan = scrollPlan(600, { ...S, overOdds: 0 }, seeded(), {
      device: "trackpad",
      reading: false,
    });
    expect(plan.length).toBeGreaterThan(8);
    const dys = plan.map((s) => s.dy);
    const peak = dys.indexOf(Math.max(...dys));
    expect(peak).toBeGreaterThan(0);
    expect(dys.at(-1)).toBeLessThan(dys[peak] as number);
    expect(plan.every((s) => s.after <= S.frame[1] || s.after >= S.look[0])).toBe(true);
    expect(plan.some((s) => (s.dx ?? 0) !== 0)).toBe(true);
    expect(Math.abs(net(plan) - 600)).toBeLessThan(S.notch[1]);
  });
});

describe("module", () => {
  it("imports nothing from autobrowse: Playwright types, its own files, the page world", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "../src/browser/human");
    for (const f of readdirSync(dir)) {
      const from = [...readFileSync(join(dir, f), "utf8").matchAll(/from "([^"]+)"/g)].map(
        (m) => m[1],
      );
      for (const m of from)
        expect(
          m === "playwright" || m === "../page-world.js" || /^\.\/[a-z]+\.js$/.test(m ?? ""),
        ).toBe(true);
    }
  });
});

/** A page and a control that record what the hands did. */
function fakes(
  box: { x: number; y: number; width: number; height: number } | null,
  field: { clickFocuses?: boolean; keysLand?: boolean; coveredFrom?: number } = {},
) {
  const log: string[] = [];
  const { clickFocuses = true, keysLand = true } = field;
  const state = { focused: false, value: "" };
  const page = {
    viewportSize: () => ({ width: 1280, height: 800 }),
    mouse: {
      move: async (x: number, y: number) => void log.push(`move ${Math.round(x)},${Math.round(y)}`),
      wheel: async (_x: number, dy: number) => void log.push(`wheel ${dy}`),
    },
    keyboard: {
      type: async (t: string, o?: { delay?: number }) => {
        log.push(`key ${t} ${o?.delay ?? 0}`);
        if (state.focused && keysLand) state.value += t;
      },
      press: async (k: string) => void log.push(`press ${k}`),
      insertText: async (t: string) => void log.push(`insert ${t.length}`),
    },
    waitForTimeout: async () => {},
  } as unknown as Page;
  const target = {
    page: () => page,
    scrollIntoViewIfNeeded: async () => {},
    boundingBox: async () => box,
    click: async (o: { position?: { x: number; y: number }; delay?: number }) => {
      log.push(
        o.position
          ? `click at ${Math.round(o.position.x)},${Math.round(o.position.y)} held ${o.delay}`
          : "click plain",
      );
      state.focused = clickFocuses;
    },
    focus: async () => {
      log.push("focus");
      state.focused = true;
    },
    // With a point: does a press there hit the control (a badge covers it from `coveredFrom` px)?
    evaluate: async (_fn: unknown, arg?: { p?: { x: number } }) =>
      arg?.p ? arg.p.x < (field.coveredFrom ?? Number.POSITIVE_INFINITY) : state.focused,
    inputValue: async () => state.value,
    fill: async (v: string) => {
      log.push(`fill ${v.length}`);
      state.value = v;
    },
    pressSequentially: async (ch: string, o: { delay: number }) =>
      void log.push(`key ${ch} ${o.delay}`),
    press: async (k: string) => void log.push(`press ${k}`),
  } as unknown as Locator;
  return { log, page, target };
}

/** Hands that never slip, for tests about the order of keys. */
const neat = { ...HUMAN_PACE, typing: { ...HUMAN_PACE.typing, typo: 0 } };

describe("hands", () => {
  it("reach the control along a path, then click inside it with the button held", async () => {
    const { log, target } = fakes({ x: 400, y: 300, width: 120, height: 30 });
    await handsFor(HUMAN_PACE, seeded()).click(target, { timeout: 1000 });
    const moves = log.filter((l) => l.startsWith("move"));
    expect(moves.length).toBeGreaterThan(5);
    const click = log.at(-1) ?? "";
    const [, x, y, held] = click.match(/^click at (\d+),(\d+) held (\d+)$/) ?? [];
    expect(Number(x)).toBeGreaterThan(0);
    expect(Number(x)).toBeLessThan(120);
    expect(Number(y)).toBeLessThan(30);
    expect(Number(held)).toBeGreaterThanOrEqual(HUMAN_PACE.mouse.hold[0]);
  });

  it("aim past a badge that covers part of the control", async () => {
    // A 300 px search box; a logo covers its right third, from x 600.
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { log, target } = fakes(
        { x: 400, y: 300, width: 300, height: 30 },
        { coveredFrom: 600 },
      );
      await handsFor(HUMAN_PACE, seeded(seed)).click(target, { timeout: 1000 });
      const [, x] = log.at(-1)?.match(/^click at (\d+),/) ?? [];
      expect(Number(x)).toBeLessThan(200);
    }
  });

  it("wheel a control below the fold into view before reaching for it", async () => {
    const { log, target } = fakes({ x: 400, y: 2300, width: 120, height: 30 });
    await handsFor(HUMAN_PACE, seeded()).click(target, { timeout: 1000 });
    const wheels = log.filter((l) => l.startsWith("wheel")).map((l) => Number(l.split(" ")[1]));
    expect(wheels.length).toBeGreaterThan(5);
    expect(wheels.reduce((n, d) => n + d, 0)).toBeGreaterThan(1500);
    expect(log.at(-1)).toMatch(/^click at/);
  });

  it("fall back to a plain click when the control has no box", async () => {
    const { log, target } = fakes(null);
    await handsFor(HUMAN_PACE, seeded()).click(target, { timeout: 1000 });
    expect(log).toEqual(["click plain"]);
  });

  it("clear the field, then type it key by key", async () => {
    const { log, target } = fakes({ x: 0, y: 0, width: 100, height: 20 });
    await handsFor(neat, seeded()).type(target, "hi", { timeout: 1000 });
    expect(log.filter((l) => /^(fill|key)/.test(l)).map((l) => l.replace(/ \d+$/, ""))).toEqual([
      "fill",
      "key h",
      "key i",
    ]);
  });

  it("focus the control when the click left focus elsewhere", async () => {
    const { log, target } = fakes({ x: 0, y: 0, width: 100, height: 20 }, { clickFocuses: false });
    await handsFor(neat, seeded()).type(target, "hi", { timeout: 1000 });
    expect(
      log.filter((l) => /^(focus|fill|key)/.test(l)).map((l) => l.replace(/ \d+$/, "")),
    ).toEqual(["focus", "fill", "key h", "key i"]);
  });

  it("fill the field when the keys landed nowhere", async () => {
    const { log, target } = fakes({ x: 0, y: 0, width: 100, height: 20 }, { keysLand: false });
    await handsFor(neat, seeded()).type(target, "hi", { timeout: 1000 });
    expect(log.at(-1)).toBe("fill 2");
  });

  it("back a slip out with Backspace", async () => {
    const { log, page } = fakes(null);
    const sloppy = {
      ...HUMAN_PACE,
      typing: { ...HUMAN_PACE.typing, typo: 1, typoRun: [1, 1] as [number, number] },
    };
    await handsFor(sloppy, seeded()).type(page, "ok", { timeout: 1000 });
    const keys = log.map((l) => l.replace(/ \d+$/, ""));
    expect(keys).toContain(`press ${BACKSPACE}`);
    const played = keys.map((k) => ({ ch: k === `press ${BACKSPACE}` ? BACKSPACE : k.slice(4) }));
    expect(typedOut(played)).toBe("ok");
  });

  it("paste long text instead of typing it", async () => {
    const { log, target } = fakes({ x: 0, y: 0, width: 100, height: 20 });
    await handsFor(HUMAN_PACE, seeded()).type(target, "x".repeat(500), { timeout: 1000 });
    expect(log.filter((l) => l.startsWith("key"))).toEqual([]);
    expect(log.at(-1)).toBe("fill 500");
  });

  it("type at the caret when handed a page", async () => {
    const { log, page } = fakes(null);
    await handsFor(neat, seeded()).type(page, "ok", { timeout: 1000 });
    expect(log.map((l) => l.replace(/ \d+$/, ""))).toEqual(["key o", "key k"]);
  });

  it("say each act to the log, on the clock, in the order it happened", async () => {
    const { page, target } = fakes({ x: 400, y: 300, width: 120, height: 30 });
    const said: HandEvent[] = [];
    const hands = handsFor(FILM_PACE, seeded(), (p, e) => {
      expect(p).toBe(page);
      said.push(e);
    });
    await hands.type(target, "hi", { timeout: 1000 });
    await hands.press(page, "Enter", { timeout: 1000 });
    await hands.scroll(page, 300);
    const kinds = said.map((e) => e.kind).filter((k, i, all) => k !== all[i - 1]);
    expect(kinds).toEqual(["move", "focus", "down", "up", "key", "scroll"]);
    expect(said.filter((e) => e.kind === "key").map((e) => e.key)).toEqual(["h", "i", "Enter"]);
    const down = said.find((e) => e.kind === "down");
    const up = said.find((e) => e.kind === "up");
    expect(down && up && up.t - down.t).toBeGreaterThanOrEqual(FILM_PACE.mouse.hold[0]);
    expect(said.find((e) => e.kind === "focus")).toMatchObject({
      box: { x: 400, y: 300, w: 120, h: 30 },
    });
  });

  it("film at a pace with no slips and no wander", () => {
    expect([FILM_PACE.typing.typo, FILM_PACE.typing.stall, FILM_PACE.drift]).toEqual([0, 0, 0]);
  });

  it("are instant with no pace", () => {
    expect(handsFor(null)).toBe(instantHands);
  });
});

describe("brisk", () => {
  it("shortens every ms range and keeps chances and counts", () => {
    const p = brisk(CALM_PACE, 2);
    expect(p.think).toEqual([175, 800]);
    expect(p.typing.hold).toEqual([23, 60]);
    expect(p.typing.typo).toBe(CALM_PACE.typing.typo);
    expect(p.typing.run).toEqual(CALM_PACE.typing.run);
    expect(p.scroll.notch).toEqual(CALM_PACE.scroll.notch);
  });
});

describe("type speed", () => {
  it("a faster speed plans the same keys in less time", async () => {
    const text = "Introducing autobrowse, a browser automation framework.";
    const plannedMs = async (speed?: number) => {
      const page = {
        keyboard: { type: async () => {}, press: async () => {} },
        waitForTimeout: async () => {},
      } as unknown as Page;
      const hands = handsFor(HUMAN_PACE, seeded(), undefined);
      const typed = await hands.type(page, text, { timeout: 1_000, ...(speed ? { speed } : {}) });
      return typed?.plannedMs ?? 0;
    };
    const base = await plannedMs();
    const fast = await plannedMs(1.5);
    expect(fast).toBeGreaterThan(base / 1.5 - base * 0.05);
    expect(fast).toBeLessThan(base / 1.5 + base * 0.05);
  });
});

describe("motion seed", () => {
  it("one seed, one stream; a fresh seed per call", () => {
    const a = mulberry(42);
    const b = mulberry(42);
    const xs = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(Array.from({ length: 5 }, mulberry(43))).not.toEqual(xs);
    expect(freshSeed()).not.toBe(freshSeed());
  });

  it("AUTOBROWSE_SEED takes a whole number only", () => {
    expect(seedOf("123")).toBe(123);
    expect(seedOf(undefined)).toBeUndefined();
    expect(seedOf("")).toBeUndefined();
    expect(seedOf("1.5")).toBeUndefined();
    expect(seedOf("-1")).toBeUndefined();
    expect(seedOf("x")).toBeUndefined();
  });
});
