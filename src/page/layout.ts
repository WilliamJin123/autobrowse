/** Text boxes for the laid-out page text (src/browser/layout.ts). */

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD", "TITLE"]);

interface Group {
  o: Element;
  t: string[];
  l: number;
  t0: number;
  r: number;
  b: number;
  lvl: number;
}

/** The page's scroll: where a frame's text boxes start on the page (src/browser/layout.ts). */
export function scroll(): { x: number; y: number } {
  return { x: Math.round(window.scrollX), y: Math.round(window.scrollY) };
}

/**
 * Each block's visible text with its page box; `lvl` is the heading level. At most `max`.
 * `at`: this frame's viewport on the page, for a frame's boxes; else the page's own scroll.
 */
export function textBoxes(
  o: number | { max: number; at: { x: number; y: number } },
): { t: string; x: number; y: number; w: number; h: number; lvl?: number }[] {
  const max = typeof o === "number" ? o : o.max;
  const shown = new Map<Element, boolean>();
  const visible = (el: Element) => {
    const known = shown.get(el);
    if (known !== undefined) return known;
    const r = el.getBoundingClientRect();
    const ok =
      r.width >= 2 &&
      r.height >= 2 &&
      (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }));
    shown.set(el, ok);
    return ok;
  };
  const display = new Map<Element, string>();
  // the nearest block-level ancestor: an inline run belongs to it
  const owner = (el: Element): Element => {
    let e: Element | null = el;
    while (e && e !== document.body) {
      let d = display.get(e);
      if (d === undefined) {
        d = getComputedStyle(e).display;
        display.set(e, d);
      }
      if (!d.startsWith("inline") && d !== "contents") return e;
      e = e.parentElement;
    }
    return document.body;
  };
  const sx = typeof o === "number" ? window.scrollX : o.at.x;
  const sy = typeof o === "number" ? window.scrollY : o.at.y;
  const groups: Group[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n && groups.length < max; n = walker.nextNode()) {
    const text = n.nodeValue;
    if (!text) continue;
    const parent = n.parentElement;
    // space between two inline elements: kept in the block it sits in, never a box of its own
    if (!text.trim()) {
      const g = groups[groups.length - 1];
      if (g && parent && owner(parent) === g.o) g.t.push(" ");
      continue;
    }
    if (!parent || parent.closest("script,style,noscript,template,svg") || SKIP.has(parent.tagName))
      continue;
    if (!visible(parent)) continue;
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const o = owner(parent);
    // clipped to nothing by its block (a screen-reader-only heading): not on screen
    if (o !== parent && !visible(o)) continue;
    let g = groups[groups.length - 1];
    if (!g || g.o !== o) {
      const h = o.closest("h1,h2,h3,h4,h5,h6");
      g = {
        o,
        t: [],
        l: r.left,
        t0: r.top,
        r: r.right,
        b: r.bottom,
        lvl: h ? Number(h.tagName[1]) : 0,
      };
      groups.push(g);
    }
    g.t.push(text);
    g.l = Math.min(g.l, r.left);
    g.t0 = Math.min(g.t0, r.top);
    g.r = Math.max(g.r, r.right);
    g.b = Math.max(g.b, r.bottom);
  }
  return groups
    .map((g) => {
      const box: { t: string; x: number; y: number; w: number; h: number; lvl?: number } = {
        t: g.t.join("").replace(/\s+/g, " ").trim(),
        x: Math.round(g.l + sx),
        y: Math.round(g.t0 + sy),
        w: Math.round(g.r - g.l),
        h: Math.round(g.b - g.t0),
      };
      if (g.lvl) box.lvl = g.lvl;
      return box;
    })
    .filter((b) => b.t && b.x + b.w > 0 && b.y + b.h > 0);
}
