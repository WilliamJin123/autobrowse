/** A Following list in a dialog (TikTok, Threads: src/browser/flows/dialog-following.ts). */
import { scrollsY } from "./dom.js";

/** Which dialog: the first `sel` match whose text matches `text` (any when omitted). */
export interface Which {
  sel: string;
  text?: string;
}

const find = (w: Which): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>(w.sel)].find(
    (x) => w.text === undefined || new RegExp(w.text).test(x.innerText),
  ) ?? null;

/** Each `/@<handle>` link's href and its row's text (the largest box around that one handle). */
export function rows(w: Which): [string, string][] {
  const d = find(w);
  if (!d) return [];
  const handles = (el: Element) =>
    new Set([...el.querySelectorAll('a[href^="/@"]')].map((x) => x.getAttribute("href"))).size;
  return [...d.querySelectorAll<HTMLElement>('a[href^="/@"]')]
    .filter((a) => a.innerText.trim())
    .map((a) => {
      let r: HTMLElement = a;
      while (r.parentElement && r.parentElement !== d && handles(r.parentElement) <= 1)
        r = r.parentElement;
      return [a.getAttribute("href") || "", r.innerText || ""];
    });
}

/** Scroll the dialog's list box (`box`, else the first box that scrolls) to its end. */
export function scroll(a: { dialog: Which; box?: string }): void {
  const d = find(a.dialog);
  if (!d) return;
  const box = a.box
    ? d.querySelector(a.box)
    : [...d.querySelectorAll("*")].find((e) => scrollsY(e, 20));
  if (box) box.scrollTop = box.scrollHeight;
}
