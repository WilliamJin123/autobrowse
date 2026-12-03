/** Shared by Node (src/browser/film-mask.ts) and the page scan: no DOM, no Node. */

export interface MaskTerms {
  /** Lower case, one space: matched inside a value or a text. */
  text: string[];
  /** A phone's digits, with and without its country code. */
  digits: string[];
}

/**
 * Whether a text holds a term: case and spaces ignored; a phone by its digits, punctuation between
 * them ignored, a 7+ digit run that ends a listed phone too.
 */
export function maskHit(s: string | null | undefined, terms: MaskTerms): boolean {
  if (!s) return false;
  const n = String(s).toLowerCase().replace(/\s+/g, " ");
  for (const t of terms.text) if (n.includes(t)) return true;
  if (!terms.digits.length) return false;
  const runs =
    String(s)
      .replace(/(\d)[\s().+\-/]+(?=\d)/g, "$1")
      .match(/\d+/g) || [];
  for (const d of terms.digits)
    for (const r of runs)
      if (r.includes(d) || (r.length >= 7 && d.slice(-r.length) === r)) return true;
  return false;
}
