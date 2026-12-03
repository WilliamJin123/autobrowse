/** Controls the aria snapshot leaves out (src/browser/extras.ts): closed-shadow controls, script-only clickables. */
import { type ElementHints, hintsOf } from "./dom.js";

export interface RawExtra {
  k: number;
  why: "closed-shadow" | "pointer";
  label: string;
  hints: ElementHints;
}

const trim80 = (s: string | null | undefined): string | null =>
  (s ? s.replace(/\s+/g, " ").trim().slice(0, 80) : null) || null;

function inClosed(el: Element): boolean {
  for (let r = el.getRootNode(); r instanceof ShadowRoot; r = r.host.getRootNode())
    if (r.host.shadowRoot === null) return true;
  return false;
}

function up(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const r = el.getRootNode();
  return r instanceof ShadowRoot ? r.host : null;
}

function shown(el: Element): boolean {
  const b = el.getBoundingClientRect();
  if (b.width < 2 || b.height < 2) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.display !== "none";
}

function underControl(el: Element, control: string): boolean {
  for (let p = up(el); p; p = up(p)) if (p.matches(control)) return true;
  return false;
}

const line = (el: Element): string =>
  (
    ((el as HTMLElement).innerText || el.textContent || "")
      .split("\n")
      .map((s) => s.trim())
      .find(Boolean) || ""
  ).slice(0, 60);

/** Over every element (closed roots included): the extras, each tagged `attr`=`k`. */
export function find(
  els: Element[],
  arg: { attr: string; max: number; control: string },
): RawExtra[] {
  const { attr, max, control } = arg;
  const out: RawExtra[] = [];
  for (const el of els) {
    if (el.hasAttribute(attr)) el.removeAttribute(attr);
    if (out.length >= max) continue;
    let why: RawExtra["why"] | null = null;
    if (el.matches(control)) {
      if (inClosed(el) && shown(el)) why = "closed-shadow";
    } else if (!["HTML", "BODY", "LABEL"].includes(el.tagName) && !el.querySelector(control)) {
      // a label or a card around a real control: the tree already gives that control a ref
      const handler =
        el.hasAttribute("onclick") ||
        (el.hasAttribute("tabindex") && (el as HTMLElement).tabIndex >= 0);
      // cursor is inherited: only the outermost element that sets it is the control
      const p = up(el);
      const pointer =
        getComputedStyle(el).cursor === "pointer" &&
        !(p && getComputedStyle(p).cursor === "pointer");
      if ((handler || pointer) && !underControl(el, control) && shown(el)) why = "pointer";
    }
    if (!why) continue;
    const h = hintsOf(el);
    const label =
      (why === "closed-shadow" && h.name) ||
      trim80(el.getAttribute("aria-label")) ||
      trim80(el.getAttribute("title")) ||
      line(el);
    if (!label) continue;
    el.setAttribute(attr, String(out.length));
    out.push({ k: out.length, why, label, hints: h });
  }
  return out;
}

/** The first match inside the element tagged `attr`=`k`; -1 for none. */
export function indexIn(els: Element[], m: { attr: string; k: string }): number {
  return els.findIndex((e) => e.closest(`[${m.attr}="${m.k}"]`) !== null);
}

/** Drop the tag from every match. */
export function unmark(els: Element[], attr: string): void {
  for (const e of els) e.removeAttribute(attr);
}
