/** Payment gate (src/gates/payment.ts). */

/** Smallest ancestor whose text names a total; "" past 4000 chars or 8 levels. */
export function totalBlock(el: Element): string {
  let n: HTMLElement | null = el as HTMLElement;
  for (let i = 0; i < 8 && n; i++) {
    const t = (n.innerText || "").trim();
    if (t.length > 4000) return "";
    if (/total|amount due|due (today|now)/i.test(t)) return t;
    n = n.parentElement;
  }
  return "";
}
