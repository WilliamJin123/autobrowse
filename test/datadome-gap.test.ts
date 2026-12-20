import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { findGap, handleTravel, outline, pieceAt } from "../src/browser/captcha/gap.js";
import { SLIDE, seeded, slidePath } from "../src/browser/human/index.js";

const DIR = join(import.meta.dirname, "fixtures/datadome");
const png = (file: string) => PNG.sync.read(readFileSync(join(DIR, file)));
/** Each fixture pair, its gap's x from the name (make.mjs). */
const puzzles = readdirSync(DIR)
  .filter((f) => f.endsWith(".bg.png"))
  .map((f) => ({
    name: f.replace(".bg.png", ""),
    x: Number(/-x(\d+)\./.exec(f)?.[1]),
    bg: png(f),
    piece: png(f.replace(".bg.png", ".frag.png")),
  }));

describe("DataDome gap", () => {
  it("has its fixtures", () => {
    expect(puzzles.map((p) => p.name).sort()).toEqual([
      "busy-x214",
      "dark-x163",
      "faint-x128",
      "light-x97",
    ]);
  });

  for (const p of puzzles)
    it(`finds the gap in ${p.name}, within 2 px, with a clear margin`, () => {
      const gap = findGap(p.bg, p.piece);
      expect(gap).not.toBeNull();
      expect(Math.abs((gap?.x ?? 0) - p.x)).toBeLessThanOrEqual(2);
      expect(gap?.margin).toBeGreaterThan(1.3);
    });

  it("an empty piece canvas (not drawn yet) has no gap", () => {
    const { bg } = puzzles[0] as (typeof puzzles)[number];
    const blank = { width: bg.width, height: bg.height, data: new Uint8Array(bg.data.length) };
    expect(outline(blank)).toEqual([]);
    expect(findGap(bg, blank)).toBeNull();
  });

  it("the outline's normals point out of the piece", () => {
    const w = 10;
    const data = new Uint8Array(w * w * 4);
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) data[(y * w + x) * 4 + 3] = 255;
    const edges = outline({ width: w, height: w, data });
    const left = edges.find((e) => e.x === 2 && e.y === 5);
    const top = edges.find((e) => e.x === 5 && e.y === 2);
    expect(left?.nx).toBeCloseTo(-1);
    expect(top?.ny).toBeCloseTo(-1);
    expect(edges.every((e) => e.x === 2 || e.x === 7 || e.y === 2 || e.y === 7)).toBe(true);
  });

  it("the handle's travel lands the piece where DataDome's own rounding puts it", () => {
    for (const x of [0, 40, 97, 163, 197])
      expect(Math.abs(pieceAt(handleTravel(x, 280), 280) - x)).toBeLessThanOrEqual(1);
    // the handle stops at width - 58
    expect(handleTravel(400, 280)).toBe(222);
  });
});

describe("slidePath", () => {
  const from = { x: 520, y: 310 };
  for (const seed of [1, 2, 3, 4, 5])
    it(`seed ${seed}: 0.8–2 s, past the end and back, the y near the line`, () => {
      const path = slidePath(from, 200, seeded(seed));
      const ms = path.reduce((n, s) => n + s.after, 0) + SLIDE.gap[0];
      expect(ms).toBeGreaterThanOrEqual(800);
      expect(ms).toBeLessThanOrEqual(2_000);
      const last = path.at(-1);
      expect(Math.abs((last?.x ?? 0) - (from.x + 200))).toBeLessThanOrEqual(1);
      const far = Math.max(...path.map((s) => s.x));
      expect(far - (from.x + 200)).toBeGreaterThan(1.5);
      expect(far - (from.x + 200)).toBeLessThan(10);
      expect(Math.max(...path.map((s) => Math.abs(s.y - from.y)))).toBeLessThan(8);
      // dense, never a metronome
      expect(path.length).toBeGreaterThan(40);
      const gaps = new Set(path.slice(0, -1).map((s) => s.after));
      expect(gaps.size).toBeGreaterThan(5);
    });

  it("the speed peaks in the first half of the run out", () => {
    const path = slidePath(from, 200, seeded(9));
    const tip = path.reduce((i, s, k) => (s.x > (path[i]?.x ?? 0) ? k : i), 0);
    const speeds = path
      .slice(1, tip)
      .map((s, i) => (s.x - (path[i]?.x ?? 0)) / Math.max(1, path[i]?.after ?? 1));
    const peak = speeds.indexOf(Math.max(...speeds));
    expect(peak).toBeLessThan(speeds.length / 2);
  });
});
