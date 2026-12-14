/** Explore marks (src/explore/marks.ts): number the controls in view, draw their boxes, find one again. */
import { deepAll, type ElementHints, hintsOf } from "./dom.js";

const SEL =
  'a[href], button, input:not([type=hidden]), select, textarea, summary, [contenteditable=""], [contenteditable=true], [onclick], [tabindex]:not([tabindex="-1"]), [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=option], [role=combobox], [role=textbox], [role=searchbox], [role=slider]';
// a control inside one of these is the same press (a span in a button)
const LEAF =
  "a, button, summary, label, [role=button], [role=link], [role=option], [role=menuitem], [role=tab]";

/** A card clickable only by script: the outermost element with cursor:pointer, holding no control. */
function pointer(el: Element): boolean {
  if (el.tagName === "LABEL" || el.tagName === "HTML" || el.tagName === "BODY") return false;
  if (getComputedStyle(el).cursor !== "pointer") return false;
  const p = el.parentElement || ((el.getRootNode() as ShadowRoot).host ?? null);
  if (p && getComputedStyle(p).cursor === "pointer") return false;
  return !el.querySelector(SEL);
}

/** In this frame: each control in view, top to bottom, tagged `attr`=`t<k>` until numbered. */
export function find(a: {
  attr: string;
  max: number;
}): { k: number; box: { x: number; y: number; w: number; h: number }; hints: ElementHints }[] {
  const all: Element[] = [];
  for (const el of deepAll(document)) {
    if (el.hasAttribute(a.attr)) el.removeAttribute(a.attr);
    if (el.matches(SEL) || pointer(el)) all.push(el);
  }
  const W = innerWidth;
  const H = innerHeight;
  const shown = (el: Element): DOMRect | null => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= H || r.left >= W)
      return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") return null;
    const x = Math.min(Math.max(r.left + r.width / 2, 0), W - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), H - 1);
    const root = el.getRootNode() as Document | ShadowRoot;
    const top = root.elementFromPoint
      ? root.elementFromPoint(x, y)
      : document.elementFromPoint(x, y);
    // a styled checkbox hides its input under its label
    const label = top?.closest?.("label");
    if (!top || !(top === el || el.contains(top) || (label && label.control === el))) return null;
    return r;
  };
  const seen: { el: Element; r: DOMRect }[] = [];
  for (const el of all) {
    const r = shown(el);
    if (!r) continue;
    const up = el.parentElement?.closest(LEAF);
    if (up && seen.some((s) => s.el === up)) continue;
    seen.push({ el, r });
  }
  seen.sort((x, y) => Math.round(x.r.top / 8) - Math.round(y.r.top / 8) || x.r.left - y.r.left);
  return seen.slice(0, a.max).map(({ el, r }, k) => {
    el.setAttribute(a.attr, `t${k}`);
    return { k, box: { x: r.left, y: r.top, w: r.width, h: r.height }, hints: hintsOf(el) };
  });
}

/** In this frame: tag `t<k>` becomes the mark's number; a control past the cap loses its tag. */
export function number(a: { attr: string; numbers: Record<string, number> }): void {
  for (const el of deepAll(document)) {
    const v = el.getAttribute(a.attr);
    if (!v?.startsWith("t")) continue;
    const n = a.numbers[v.slice(1)];
    if (n) el.setAttribute(a.attr, String(n));
    else el.removeAttribute(a.attr);
  }
}

/** Of these points, the ones where the page's top element is a frame (no dialog over it). */
export function framesOnTop(points: [number, number][]): boolean[] {
  return points.map(([x, y]) => {
    const top = document.elementFromPoint(x, y);
    return !!top && (top.tagName === "IFRAME" || top.tagName === "FRAME");
  });
}

/**
 * The numbered boxes in a layer no press reaches (`name` its attribute); no `found` takes it away.
 * A control in this frame tagged `attr`=n is measured again: a page that moved since the find
 * (an animated panel) gets its box where the control is now. Answers the boxes it drew.
 */
export function layer(a: {
  name: string;
  attr?: string;
  colours: string[];
  found: { n: number; box: { x: number; y: number; w: number; h: number } }[] | null;
}): { x: number; y: number; w: number; h: number }[] {
  for (const old of document.querySelectorAll(`[${a.name}]`)) old.remove();
  if (!a.found) return [];
  const now = new Map<string, DOMRect>();
  if (a.attr)
    for (const el of deepAll(document)) {
      const v = el.getAttribute(a.attr);
      if (v) now.set(v, el.getBoundingClientRect());
    }
  const drawn = a.found.map(({ n, box }) => {
    const r = now.get(String(n));
    return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : box;
  });
  const host = document.createElement("div");
  host.setAttribute(a.name, "");
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none";
  const root = host.attachShadow({ mode: "closed" });
  for (const [i, { n }] of a.found.entries()) {
    const box = drawn[i] as { x: number; y: number; w: number; h: number };
    const c = a.colours[n % a.colours.length];
    const b = document.createElement("div");
    b.style.cssText = `position:fixed;box-sizing:border-box;border:2px solid ${c};left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;
    const t = document.createElement("div");
    t.textContent = String(n);
    t.style.cssText = `position:absolute;left:-2px;${box.y < 16 ? "top:0" : "top:-16px"};background:${c};color:#fff;font:bold 11px/14px monospace;padding:0 3px`;
    b.appendChild(t);
    root.appendChild(b);
  }
  document.documentElement.appendChild(host);
  return drawn;
}

/** The page's scroll: offset, full height, view height. */
export function scroll(): { y: number; h: number; view: number } {
  const el = document.scrollingElement ?? document.documentElement;
  return { y: el.scrollTop, h: el.scrollHeight, view: innerHeight };
}

/** In this frame: the hints of the element tagged `attr`, shadow roots included. */
export function tagged(attr: string): ElementHints | null {
  const roots: (Document | ShadowRoot)[] = [document];
  for (let r = roots.shift(); r; r = roots.shift()) {
    const el = r.querySelector(`[${attr}]`);
    if (el) return hintsOf(el);
    for (const e of r.querySelectorAll("*")) if (e.shadowRoot) roots.push(e.shadowRoot);
  }
  return null;
}

/** The element under a viewport point, tagged `attr`, and the point inside it from its top-left; an iframe stays the iframe. */
export function atPoint(a: {
  x: number;
  y: number;
  attr: string;
}): { x: number; y: number } | null {
  const el = document.elementFromPoint(a.x, a.y);
  if (!el) return null;
  el.setAttribute(a.attr, "1");
  const r = el.getBoundingClientRect();
  return { x: Math.round(a.x - r.left), y: Math.round(a.y - r.top) };
}

/** A frame element's border: where its viewport starts inside its box. */
export function edge(e: Element): { l: number; t: number } {
  return { l: e.clientLeft, t: e.clientTop };
}

/** Set (`value` a string) or take away (null) an attribute on the element. */
export function mark(e: Element, a: { name: string; value: string | null }): void {
  if (a.value === null) e.removeAttribute(a.name);
  else e.setAttribute(a.name, a.value);
}
