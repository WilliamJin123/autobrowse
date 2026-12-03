/** Screen landmarks (src/browser/screens.ts). */

const seen = (e: Element) => {
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
const clean = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
function said(e: Element): string {
  const i = e as HTMLInputElement;
  return clean(
    e.getAttribute("aria-label") ||
      e.getAttribute("placeholder") ||
      e.textContent ||
      (i.type === "submit" || i.type === "button" ? i.value : ""),
  );
}
function label(e: Element): string {
  return clean(
    e.getAttribute("aria-label") ||
      e.getAttribute("placeholder") ||
      (e as HTMLInputElement).labels?.[0]?.textContent ||
      e.getAttribute("name") ||
      e.getAttribute("type") ||
      e.tagName.toLowerCase(),
  );
}

/**
 * Visible headings, buttons and fields by their names, headings first. A field is named by its
 * label, never its value: what a person typed (a password) must not become a landmark.
 */
export function landmarks(): string[] {
  const out: string[] = [];
  for (const e of document.querySelectorAll("h1, h2, h3, [role=heading]"))
    if (seen(e) && said(e)) out.push(`heading ${said(e)}`);
  for (const e of document.querySelectorAll("button, [role=button], input[type=submit]"))
    if (seen(e) && said(e)) out.push(`button ${said(e)}`);
  for (const e of document.querySelectorAll(
    "input:not([type=hidden]):not([type=submit]):not([type=button]), textarea",
  ))
    if (seen(e)) out.push(`field ${label(e)}`);
  return out.slice(0, 60);
}
