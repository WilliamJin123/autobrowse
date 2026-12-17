/** Hands (src/browser/human): the page side of pointer, focus and field checks. */
import { focused, fieldPrint as printOf } from "./dom.js";
import type { Point, Size } from "./types.js";

/** The window's size: headed Chrome is not emulated, so Playwright has no viewport. */
export const view = (): Size => ({ width: innerWidth, height: innerHeight });

/** A dot that follows the pointer, for watching a headed run. Once per document. */
export function pointerDot(): void {
  const w = window as Window & { __handsDot?: HTMLElement };
  if (w.__handsDot) return;
  const put = () => {
    const d = document.createElement("div");
    d.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:rgba(232,135,90,.85);box-shadow:0 0 0 2px #fff;left:-20px;top:-20px";
    document.documentElement.appendChild(d);
    addEventListener(
      "mousemove",
      (e) => {
        d.style.left = `${e.clientX}px`;
        d.style.top = `${e.clientY}px`;
      },
      true,
    );
    w.__handsDot = d;
  };
  if (document.documentElement) put();
  else addEventListener("DOMContentLoaded", put);
}

/** A wheel at `at` scrolls the page: no pane or frame under it that scrolls itself. */
export function scrollsPage(at: Point): boolean {
  let el = document.elementFromPoint(at.x, at.y);
  if (!el) return false;
  const root = document.scrollingElement;
  for (; el && el !== root && el !== document.body; el = el.parentElement) {
    if (el.tagName === "IFRAME") return false;
    const s = getComputedStyle(el);
    if (/auto|scroll|overlay/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1)
      return false;
  }
  return true;
}

/**
 * A press at `p` (page px, as `box` is) lands on the control or inside it. In the control's
 * own frame: the box and its client rect differ by the frame's offset.
 */
export function hits(el: Element, a: { box: Point; p: Point }): boolean {
  const r = el.getBoundingClientRect();
  const hit = el.ownerDocument.elementFromPoint(a.p.x - a.box.x + r.x, a.p.y - a.box.y + r.y);
  return !!hit && (hit === el || el.contains(hit));
}

/** A press at `p` lands on the field's own label (a floating label over an empty box, UKG): the page sends it to the field. */
export function onLabel(el: Element, a: { box: Point; p: Point }): boolean {
  const r = el.getBoundingClientRect();
  const hit = el.ownerDocument.elementFromPoint(a.p.x - a.box.x + r.x, a.p.y - a.box.y + r.y);
  return hit?.closest("label")?.control === el;
}

/** Tag, name, id, autocomplete, form: what a page changes to send a value elsewhere. */
export const fieldPrint = (el: Element): string => printOf(el);

/** The locator still finds the element held. */
export const same = (el: Element, held: Element): boolean => el === held;

/** The control (or something inside it) has focus, through shadow roots. */
export const hasFocus = (el: Element): boolean => focused(el);

/** A dropdown: a native select, or a control that opens a list. Null: a field that takes keys. */
export function dropdownKind(el: Element): "select" | "list" | null {
  if (el.tagName === "SELECT") return "select";
  // a label fills its field (Playwright retargets); fields and editors take keys
  if (/^(INPUT|TEXTAREA|LABEL)$/.test(el.tagName)) return null;
  if (el.getAttribute("role") === "combobox") return "list";
  const takesKeys =
    (el as HTMLElement).isContentEditable ||
    el.querySelector("input, textarea, select, [contenteditable]");
  return takesKeys ? null : "list";
}

/** Steps up to the nearest ancestor with a size (0: the element itself); at most 6. */
export function sizedAncestor(el: Element): number {
  let n = 0;
  for (let e: Element | null = el; e && n <= 6; e = e.parentElement, n++) {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return n;
  }
  return 0;
}

/**
 * Characters the field holds: its maxlength, else 1 for a box in a row of code boxes
 * (`codeEntry-0`, `otp-1`, "digit 1"); null for an ordinary field.
 */
export function boxWidth(el: Element): number | null {
  const input = el as HTMLInputElement;
  if (input.maxLength && input.maxLength > 0) return input.maxLength;
  const label = `${input.id} ${input.name ?? ""} ${input.getAttribute("aria-label") ?? ""}`;
  const siblings = input.parentElement?.parentElement?.querySelectorAll("input").length ?? 0;
  return siblings >= 4 && /code|otp|digit|pin/i.test(label) ? 1 : null;
}
