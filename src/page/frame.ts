/** Frames and the window (src/browser/frames.ts, film.ts, launch-hygiene.ts, park.ts). */

/** A trivial answer: the page's JS runs. */
export function ping(): number {
  return 1;
}

/** The viewport in CSS px. */
export function innerSize(): [number, number] {
  return [innerWidth, innerHeight];
}

/**
 * How the parent finds this iframe element: id, title, name, then src without its query, plus
 * `nth` when not unique. Null when the frame is hidden.
 */
export function frameSelector(e: Element): string | null {
  const r = e.getBoundingClientRect();
  const style = getComputedStyle(e);
  if (r.width < 2 || r.height < 2 || style.visibility === "hidden" || style.display === "none")
    return null;
  const f = e as HTMLIFrameElement;
  const tag = e.tagName.toLowerCase();
  const src = e.getAttribute("src") ?? "";
  const sel = e.id
    ? `${tag}#${CSS.escape(e.id)}`
    : f.title
      ? `${tag}[title=${JSON.stringify(f.title)}]`
      : f.name
        ? `${tag}[name=${JSON.stringify(f.name)}]`
        : src && !src.startsWith("javascript:")
          ? `${tag}[src^=${JSON.stringify(src.split("?")[0])}]`
          : tag;
  const all = [...e.ownerDocument.querySelectorAll(sel)];
  const k = all.indexOf(e);
  return all.length > 1 && k >= 0 ? `${sel} >> nth=${k}` : sel;
}
