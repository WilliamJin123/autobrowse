/** Card fields (src/browser/card-mask.ts). */

/** A field `selector` finds holds a value. */
export function cardFilled(selector: string): boolean {
  return [...document.querySelectorAll(selector)].some(
    (e) => ((e as HTMLInputElement).value ?? "").trim() !== "",
  );
}
