/** Reads and moves any site's flows share: links, JSON scripts, a cookie, a meta tag, scrolling. */

/** Each matching element's `href` attribute, as written ("" when none). */
export function hrefs(sel: string): string[] {
  return [...document.querySelectorAll(sel)].map((a) => a.getAttribute("href") ?? "");
}

/** The text of each script matching `sel` that holds any of `has` (all of them when `has` is empty). */
export function scripts(a: { sel: string; has: string[] }): string[] {
  return [...document.querySelectorAll(a.sel)]
    .map((s) => s.textContent ?? "")
    .filter((t) => !a.has.length || a.has.some((h) => t.includes(h)));
}

/** A cookie's value on this document; null when unset. */
export function cookie(name: string): string | null {
  for (const part of document.cookie.split(/;\s*/)) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at) === name) return part.slice(at + 1);
  }
  return null;
}

/** A `<meta name=…>` tag's content; "" when none. */
export function meta(name: string): string {
  return (
    [...document.querySelectorAll("meta[name]")]
      .find((m) => m.getAttribute("name") === name)
      ?.getAttribute("content") ?? ""
  );
}

/** Scroll smoothly to the page's foot (a feed loads more there). */
export function toFoot(): void {
  scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
}

/** Scroll the last match into view, smoothly; the match count. */
export function lastInView(sel: string): number {
  const all = [...document.querySelectorAll(sel)];
  all.at(-1)?.scrollIntoView({ block: "end", behavior: "smooth" });
  return all.length;
}
