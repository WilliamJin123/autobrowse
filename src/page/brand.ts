/**
 * `web GET /brand` (src/browser/brand.ts): a site's brand from computed styles. Colours stay as
 * the browser gives them (`rgb(…)`, `oklch(…)`): read parses both.
 */

export interface BrandCaps {
  headings: number;
  buttons: number;
  links: number;
  logos: number;
  svgChars: number;
}

/** No colour a person sees: none, or under half opaque (read drops those too; here they would fill the caps). */
function clear(c: string | null | undefined): boolean {
  if (!c || c === "transparent") return true;
  const a = /(?:,|\/)\s*([\d.]+%?)\s*\)$/.exec(c.startsWith("rgb(") ? "" : c)?.[1];
  if (!a) return false;
  return (a.endsWith("%") ? Number.parseFloat(a) / 100 : Number(a)) < 0.5;
}

function shown(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const s = getComputedStyle(el);
  return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
}

function area(el: Element): number {
  const r = el.getBoundingClientRect();
  return Math.round(r.width * r.height);
}

/** The fill a person sees: a gradient's first stop (it paints over the colour), else the colour. */
function fill(el: Element): string | null {
  const s = getComputedStyle(el);
  const m = /gradient\(.*?((?:rgba?|hsla?|lab|lch|oklab|oklch|color)\([^()]*\))/.exec(
    s.backgroundImage,
  )?.[1];
  if (m && !clear(m)) return m;
  return clear(s.backgroundColor) ? null : s.backgroundColor;
}

/** The site's root, or a locale root (/en, /en-us). */
function home(a: HTMLAnchorElement | null): boolean {
  if (!a) return false;
  try {
    const u = new URL(a.href, location.href);
    return u.origin === location.origin && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** The element or one of its 3 parents is named logo or brand. */
function says(el: Element): boolean {
  let at: Element | null = el;
  for (let n = 0; at && n < 4; at = at.parentElement, n++) {
    const words = [
      at.id,
      at.getAttribute("class") ?? "",
      at.getAttribute("alt") ?? "",
      at.getAttribute("aria-label") ?? "",
      at.getAttribute("title") ?? "",
      n === 0 ? (at.getAttribute("src") ?? "") : "",
    ].join(" ");
    if (/logo|brand/i.test(words)) return true;
  }
  return false;
}

/** The page's brand styles. The shape is `BrandProbe` in `@william_jin/read`; keep the two alike. */
export function readBrand(caps: BrandCaps): {
  themeColor: string | null;
  body: { background: string; color: string; font: string };
  /** Visible h1 and h2, first `caps.headings`. */
  headings: { font: string; color: string }[];
  /** Visible buttons and button-like links with a fill; `area` in px². */
  buttons: { background: string; color: string; area: number }[];
  /** Visible links' text colours. */
  links: { color: string }[];
  /** Images and SVGs named logo or brand, or in the home link; `svg` is the markup. */
  logos: { src: string | null; svg: string | null; named: boolean; top: boolean; area: number }[];
} {
  const all = (q: string) => [...document.querySelectorAll(q)];
  const root = document.documentElement;
  const body = document.body ?? root;
  // no fill on body or html: the browser's canvas, white in the light scheme
  const background = fill(body) ?? fill(root) ?? "rgb(255, 255, 255)";

  const theme = all('meta[name="theme-color"]').find(
    (m) => !(m as HTMLMetaElement).media || matchMedia((m as HTMLMetaElement).media).matches,
  ) as HTMLMetaElement | undefined;

  const headings = all("h1, h2")
    .filter(shown)
    .slice(0, caps.headings)
    .map((h) => ({ font: getComputedStyle(h).fontFamily, color: getComputedStyle(h).color }));

  const buttons: { background: string; color: string; area: number }[] = [];
  const plain: Element[] = [];
  for (const el of all(
    'button, [role="button"], input[type="submit"], input[type="button"], a[href]',
  )) {
    if (!shown(el)) continue;
    const bg = fill(el);
    if (bg && bg !== background) {
      if (buttons.length < caps.buttons)
        buttons.push({ background: bg, color: getComputedStyle(el).color, area: area(el) });
    } else if (el.tagName === "A" && (el.textContent ?? "").trim()) plain.push(el); // a link around a picture has no text colour
  }
  const links = plain.slice(0, caps.links).map((a) => ({ color: getComputedStyle(a).color }));

  const logos: {
    src: string | null;
    svg: string | null;
    named: boolean;
    top: boolean;
    area: number;
  }[] = [];
  const seen = new Set<string>();
  for (const el of all("img, svg")) {
    if (logos.length >= caps.logos) break;
    // an svg inside an svg is part of its parent's picture
    if (el.parentElement?.closest("svg") || !shown(el)) continue;
    const named = says(el);
    if (!named && !home(el.closest("a"))) continue;
    const img = el.tagName === "IMG" ? (el as HTMLImageElement) : null;
    const src = img ? img.currentSrc || img.src || null : null;
    const svg = img ? null : el.outerHTML;
    // a sprite reference (<use href="#id">) is no picture outside this page
    if (svg !== null && (svg.length > caps.svgChars || /<use[\s>]/i.test(svg))) continue;
    if (img && !src) continue;
    const key = src ?? svg ?? "";
    if (seen.has(key)) continue;
    seen.add(key);
    logos.push({
      src,
      svg,
      named,
      top: !!el.closest('header, nav, [role="banner"]'),
      area: area(el),
    });
  }

  return {
    themeColor: theme?.content.trim() || null,
    body: {
      background,
      color: getComputedStyle(body).color,
      font: getComputedStyle(body).fontFamily,
    },
    headings,
    buttons,
    links,
    logos,
  };
}
