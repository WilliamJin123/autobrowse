/** The film mask scan (src/browser/film-mask.ts), run in a frame's isolated world over CDP. */
import { type MaskTerms, maskHit } from "./mask-hit.js";

interface El {
  id: string;
  hit: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MaskState {
  ids: WeakMap<Element, string>;
  n: number;
  doc: string;
}

/**
 * Fields that hold a value, and the smallest elements whose text holds a term. Ids last an
 * element's life (a WeakMap in the world). Frame CSS px.
 */
export function scan(terms: MaskTerms): {
  vw: number;
  vh: number;
  sx: number;
  sy: number;
  els: El[];
} {
  const hit = (s: string | null | undefined) => maskHit(s, terms);
  const g = globalThis as { __abwMask?: MaskState };
  g.__abwMask ??= { ids: new WeakMap(), n: 0, doc: Math.random().toString(36).slice(2, 8) };
  const st = g.__abwMask;
  const idOf = (e: Element) => {
    let i = st.ids.get(e);
    if (!i) {
      i = `${st.doc}-${++st.n}`;
      st.ids.set(e, i);
    }
    return i;
  };
  const vw = innerWidth;
  const vh = innerHeight;
  const els: El[] = [];
  const add = (e: Element, h: boolean, r: DOMRect) => {
    // up to a view outside: a field that scrolls in between two samples is boxed on its way
    if (
      !(r.width > 0 && r.height > 0) ||
      r.right < -vw ||
      r.bottom < -vh ||
      r.left > 2 * vw ||
      r.top > 2 * vh
    )
      return;
    els.push({ id: idOf(e), hit: h, x: r.left, y: r.top, w: r.width, h: r.height });
  };
  const roots: (Document | ShadowRoot)[] = [document];
  for (let i = 0; i < roots.length; i++)
    for (const e of (roots[i] as Document | ShadowRoot).querySelectorAll("*"))
      if (e.shadowRoot) roots.push(e.shadowRoot);
  for (const root of roots)
    for (const f of root.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >("input, textarea, select")) {
      if (f.type === "hidden") continue;
      const v =
        f.tagName === "SELECT"
          ? ((f as HTMLSelectElement).selectedOptions[0]?.text ?? "")
          : (f as HTMLInputElement).value;
      if (v) add(f, hit(v), f.getBoundingClientRect());
    }
  // the focused field even while empty: its first keys may land between two samples, as it moves
  let ae = document.activeElement;
  while (ae?.shadowRoot?.activeElement) ae = ae.shadowRoot.activeElement;
  if (
    ae &&
    (ae.tagName === "INPUT" ||
      ae.tagName === "TEXTAREA" ||
      (ae as HTMLElement).isContentEditable) &&
    !(ae as HTMLInputElement).value &&
    !ae.textContent
  )
    add(ae, false, ae.getBoundingClientRect());
  const visit = (e: Element): boolean => {
    if (!hit(e.textContent)) return false;
    let inner = false;
    for (const c of e.children) if (visit(c)) inner = true;
    if (!inner) {
      const rg = document.createRange();
      rg.selectNodeContents(e);
      add(e, true, rg.getBoundingClientRect());
    }
    return true;
  };
  if (document.body) visit(document.body);
  for (const root of roots.slice(1)) for (const c of root.children) visit(c);
  return { vw, vh, sx: scrollX, sy: scrollY, els };
}
