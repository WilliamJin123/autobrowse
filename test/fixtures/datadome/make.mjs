// Synthetic DataDome slider puzzles (no real images: no personal data). Each is a 280-wide
// background with a jigsaw gap shaded in, and the piece canvas as DataDome draws it: the same
// size, the piece at x 0, at the gap's height. `node test/fixtures/datadome/make.mjs` rewrites
// the PNGs; the gap's x goes in the file name.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

const W = 280;
const H = 155;
const dir = import.meta.dirname;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A photo-like scene: a sky gradient, hills, blobs, hard lines (edges that are not the gap), grain. */
function scene(r, busy) {
  const px = new Float32Array(W * H * 3);
  const set = (x, y, c, a = 1) => {
    const i = (y * W + x) * 3;
    for (let k = 0; k < 3; k++) px[i + k] = px[i + k] * (1 - a) + c[k] * a;
  };
  const top = [80 + r() * 120, 120 + r() * 100, 180 + r() * 70];
  const low = [200 + r() * 50, 160 + r() * 80, 100 + r() * 100];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const t = y / H;
      set(
        x,
        y,
        top.map((c, k) => c * (1 - t) + low[k] * t),
      );
    }
  for (let h = 0; h < 3; h++) {
    const c = [30 + r() * 120, 60 + r() * 120, 20 + r() * 80];
    const base = H * (0.45 + 0.15 * h);
    const f = 0.01 + r() * 0.03;
    const ph = r() * 6;
    for (let x = 0; x < W; x++) {
      const yh = Math.round(base + 14 * Math.sin(x * f + ph));
      for (let y = Math.max(0, yh); y < H; y++) set(x, y, c, 0.85);
    }
  }
  const blobs = busy ? 14 : 6;
  for (let b = 0; b < blobs; b++) {
    const cx = r() * W;
    const cy = r() * H;
    const rx = 6 + r() * 30;
    const ry = 6 + r() * 20;
    const c = [r() * 255, r() * 255, r() * 255];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        if (d < 1) set(x, y, c, 0.7 * (1 - d) + 0.2);
      }
  }
  if (busy)
    for (let l = 0; l < 6; l++) {
      // a fence post, a window frame: sharp straight edges
      const x0 = Math.floor(r() * W);
      const w = 3 + Math.floor(r() * 10);
      const c = [r() * 80, r() * 80, r() * 80];
      for (let y = 0; y < H; y++) for (let x = x0; x < Math.min(W, x0 + w); x++) set(x, y, c, 0.9);
    }
  for (let i = 0; i < px.length; i++) px[i] = Math.min(255, Math.max(0, px[i] + (r() - 0.5) * 18));
  return px;
}

/** The jigsaw piece: a square with a knob on top and one on the right. */
function inPiece(x, y) {
  const s = 44;
  const k = 8;
  if (x >= 0 && y >= k && x < s && y < s + k) return true;
  if ((x - s / 2) ** 2 + (y - k) ** 2 < k * k) return true;
  return (x - s) ** 2 + (y - k - s / 2) ** 2 < k * k;
}
function make(name, seed, o) {
  const r = rng(seed);
  const px = scene(r, o.busy);
  const gx = o.x;
  const gy = o.y;
  const bg = new PNG({ width: W, height: H });
  const piece = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const j = (y * W + x) * 3;
      let c = [px[j], px[j + 1], px[j + 2]];
      const lx = x - gx;
      const ly = y - gy;
      if (inPiece(lx, ly)) {
        // the gap: shaded toward o.shade, a lighter rim inside its edge
        const rim =
          !inPiece(lx - 2, ly) ||
          !inPiece(lx + 2, ly) ||
          !inPiece(lx, ly - 2) ||
          !inPiece(lx, ly + 2);
        const a = rim ? Math.min(0.9, o.alpha + 0.25) : o.alpha;
        c = c.map((v) => v * (1 - a) + o.shade * a);
      }
      bg.data[i] = c[0];
      bg.data[i + 1] = c[1];
      bg.data[i + 2] = c[2];
      bg.data[i + 3] = 255;
      // the piece: the scene under the gap, at x 0, a light rim, soft alpha at its edge
      const sx = x + gx;
      if (inPiece(x, ly) && sx < W) {
        const k = (y * W + sx) * 3;
        const rim =
          !inPiece(x - 1, ly) || !inPiece(x + 1, ly) || !inPiece(x, ly - 1) || !inPiece(x, ly + 1);
        const p = [px[k], px[k + 1], px[k + 2]].map((v) => (rim ? v * 0.4 + 255 * 0.6 : v));
        piece.data[i] = p[0];
        piece.data[i + 1] = p[1];
        piece.data[i + 2] = p[2];
        piece.data[i + 3] = rim ? 200 : 255;
      }
    }
  writeFileSync(join(dir, `${name}-x${gx}.bg.png`), PNG.sync.write(bg));
  writeFileSync(join(dir, `${name}-x${gx}.frag.png`), PNG.sync.write(piece));
}

make("dark", 1, { x: 163, y: 40, shade: 0, alpha: 0.45, busy: false });
make("light", 2, { x: 97, y: 70, shade: 255, alpha: 0.35, busy: false });
make("busy", 3, { x: 214, y: 22, shade: 0, alpha: 0.3, busy: true });
make("faint", 4, { x: 128, y: 55, shade: 255, alpha: 0.18, busy: true });
