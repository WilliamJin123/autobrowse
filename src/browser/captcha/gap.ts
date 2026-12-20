/**
 * DataDome's slider puzzle, by pixels, not a model (12-19). Its frame draws two canvases of the
 * same size: the background with the gap cut in it, and the piece (`<challenge>.frag.png`) at x 0
 * of its own canvas, at the gap's height. The gap is the shift that lays the piece's outline on
 * the background's strongest edges across that outline. Pure: pixels in, a shift out.
 */

/** RGBA pixels row by row, as a canvas's `getImageData` gives them. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface Gap {
  /** How far right the piece goes, canvas px. */
  x: number;
  /** Mean edge strength across the outline at `x` (0–~1000). */
  score: number;
  /** `score` over the best shift away from `x`: under ~1.3 the answer is a guess. */
  margin: number;
}

interface Edge {
  x: number;
  y: number;
  /** Outward normal, unit length. */
  nx: number;
  ny: number;
}

/** The piece's outline: opaque pixels next to clear ones, each with its outward normal. */
export function outline(piece: Pixels): Edge[] {
  const { width: w, height: h, data } = piece;
  const solid = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < w && y < h && (data[(y * w + x) * 4 + 3] ?? 0) > 127;
  const out: Edge[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue;
      let nx = 0;
      let ny = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if ((dx || dy) && !solid(x + dx, y + dy)) {
            nx += dx;
            ny += dy;
          }
      const n = Math.hypot(nx, ny);
      if (n > 0) out.push({ x, y, nx: nx / n, ny: ny / n });
    }
  return out;
}

/** Sobel gradients of the luma: x and y, one value per pixel. */
function gradients(p: Pixels): { gx: Float32Array; gy: Float32Array } {
  const { width: w, height: h, data } = p;
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++)
    luma[i] =
      0.299 * (data[i * 4] ?? 0) + 0.587 * (data[i * 4 + 1] ?? 0) + 0.114 * (data[i * 4 + 2] ?? 0);
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const at = (x: number, y: number) =>
    luma[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))] ?? 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const tl = at(x - 1, y - 1);
      const tr = at(x + 1, y - 1);
      const bl = at(x - 1, y + 1);
      const br = at(x + 1, y + 1);
      gx[y * w + x] = tr + 2 * at(x + 1, y) + br - tl - 2 * at(x - 1, y) - bl;
      gy[y * w + x] = bl + 2 * at(x, y + 1) + br - tl - 2 * at(x, y - 1) - tr;
    }
  return { gx, gy };
}

/**
 * The shift that puts the piece in its gap. Each shift scores the background's gradient across
 * the outline (along its normal, so a plain edge that only grazes the outline scores low); the
 * best wins. Null: no piece drawn, or one as wide as the background.
 */
export function findGap(bg: Pixels, piece: Pixels): Gap | null {
  const edges = outline(piece);
  if (!edges.length) return null;
  const right = Math.max(...edges.map((e) => e.x));
  const left = Math.min(...edges.map((e) => e.x));
  const last = bg.width - 1 - right;
  if (last < 1) return null;
  const { gx, gy } = gradients(bg);
  const scores = new Float64Array(last + 1);
  for (let s = 0; s <= last; s++) {
    let sum = 0;
    let n = 0;
    for (const e of edges) {
      if (e.y >= bg.height) continue;
      const i = e.y * bg.width + e.x + s;
      sum += Math.abs((gx[i] ?? 0) * e.nx + (gy[i] ?? 0) * e.ny);
      n++;
    }
    scores[s] = n ? sum / n : 0;
  }
  let x = 0;
  for (let s = 1; s <= last; s++) if ((scores[s] ?? 0) > (scores[x] ?? 0)) x = s;
  // the runner-up away from the peak: a third of the piece's width either side is the same answer
  const near = Math.max(3, Math.round((right - left + 1) / 3));
  let next = 0;
  for (let s = 0; s <= last; s++) if (Math.abs(s - x) > near) next = Math.max(next, scores[s] ?? 0);
  const score = scores[x] ?? 0;
  return { x, score, margin: next > 0 ? score / next : Number.POSITIVE_INFINITY };
}

/** DataDome's handle is 63 px wide; the piece stops 20 px short of the handle's travel (its ct.js). */
export const HANDLE = 63;
const SHORT = 20;

/**
 * How far the handle goes for the piece to move `x` CSS px, in a puzzle `width` CSS px wide:
 * DataDome moves the piece `(width - 83) / (width - 63)` as far as the handle, and stops the
 * handle at `width - 58`.
 */
export function handleTravel(x: number, width: number): number {
  const travel = (x * (width - HANDLE)) / (width - HANDLE - SHORT);
  return Math.min(width - HANDLE + 5, Math.max(0, travel));
}

/** Where the piece lands for a handle moved `travel` px: DataDome's own rounding. */
export const pieceAt = (travel: number, width: number): number =>
  Math.round(((width - HANDLE - SHORT) / (width - HANDLE)) * travel);
