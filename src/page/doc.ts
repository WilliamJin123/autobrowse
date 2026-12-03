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

/** Each matching link's resolved URL (`a.href`), "" for a non-link. */
export function links(sel: string): string[] {
  return [...document.querySelectorAll(sel)].map((a) => (a as HTMLAnchorElement).href ?? "");
}

/** The text of the element with this id (a data script); null when none. */
export function textById(id: string): string | null {
  return document.getElementById(id)?.textContent ?? null;
}

/** The element's own `click()`, by id: reaches a hidden input a pointer cannot. */
export function clickById(id: string): void {
  document.getElementById(id)?.click();
}

/** A button takes a press: not `disabled`, not `aria-disabled="true"`. */
export function enabled(el: Element): boolean {
  return !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true";
}

/** An attribute of the first match; null when no match or no attribute. */
export function attr(a: { sel: string; name: string }): string | null {
  return document.querySelector(a.sel)?.getAttribute(a.name) ?? null;
}

/** The viewport's height in CSS px. */
export function viewHeight(): number {
  return innerHeight;
}

/**
 * The href of the first `sel` link whose text is `text`. `shown`: the text a person sees
 * (`innerText`); else all of it (`textContent`, which a collapsed nav label still holds).
 */
export function hrefByText(a: { sel: string; text: string; shown: boolean }): string | null {
  return (
    [...document.querySelectorAll<HTMLElement>(a.sel)]
      .find((el) => ((a.shown ? el.innerText : el.textContent) ?? "").trim() === a.text)
      ?.getAttribute("href") ?? null
  );
}

/** The first capture group of the first pattern that matches the page's HTML; null when none does. */
export function htmlMatch(patterns: string[]): string | null {
  const h = document.documentElement.innerHTML;
  for (const p of patterns) {
    const m = new RegExp(p).exec(h);
    if (m) return m[1] ?? null;
  }
  return null;
}

/** Each match's `textContent`; "" for an empty one. */
export function texts(sel: string): string[] {
  return [...document.querySelectorAll(sel)].map((e) => e.textContent ?? "");
}

/** An editor's text, one line per `<p>` child; null when it holds anything else. */
export function paragraphs(el: Element): string | null {
  const kids = [...el.children];
  return kids.length && kids.every((k) => k.tagName === "P")
    ? kids.map((k) => k.textContent ?? "").join("\n")
    : null;
}

/** The element's computed `background-image` ("none" when unset). */
export function background(el: Element): string {
  return getComputedStyle(el).backgroundImage;
}

/** A field's text: an input's `value`, else what it shows (`innerText`). */
export function valueOrText(el: Element): string {
  return (el as HTMLInputElement).value ?? (el as HTMLElement).innerText;
}

/** Each element's id, empty ones left out. */
export function ids(els: Element[]): string[] {
  return els.map((e) => e.id).filter(Boolean);
}

/** Each element's shown text (`innerText`). */
export function shownTexts(els: Element[]): string[] {
  return els.map((e) => (e as HTMLElement).innerText);
}

/** The first match's shown text, one entry per non-blank line. */
export function lines(sel: string): string[] {
  return ((document.querySelector<HTMLElement>(sel)?.innerText ?? "") as string)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** The window's outer and inner size and its device pixel ratio. */
export function view(): {
  outerW: number;
  outerH: number;
  innerW: number;
  innerH: number;
  dpr: number;
} {
  return {
    outerW: outerWidth,
    outerH: outerHeight,
    innerW: innerWidth,
    innerH: innerHeight,
    dpr: devicePixelRatio,
  };
}

/** The document's URL as the page holds it now. */
export function href(): string {
  return location.href;
}

/** The value of the field a `<label>` names (by `for`, else the next box in its parent); "" when none. */
export function valueByLabel(label: string): string {
  const lab = [...document.querySelectorAll("label")].find(
    (x) => x.textContent?.trim().toLowerCase() === label,
  );
  const box =
    (lab?.htmlFor ? document.getElementById(lab.htmlFor) : null) ??
    lab?.parentElement?.querySelector("input,textarea");
  return (box as HTMLInputElement | null | undefined)?.value ?? "";
}

/** The page's text parsed as JSON (a JSON endpoint opened as a page); null when it is not. */
export function jsonBody(): unknown {
  try {
    return JSON.parse(document.body.innerText) as unknown;
  } catch {
    return null;
  }
}

/** The element's tag, lower case. */
export function tag(el: Element): string {
  return el.tagName.toLowerCase();
}

/** One fetch from the page, with its cookies (src/browser/page-json.ts); the body whole. */
export async function fetchText(a: {
  url: string;
  o: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    credentials?: "include" | "omit" | "same-origin";
  };
}): Promise<{ status: number; url: string; contentType: string; text: string }> {
  const { url, o } = a;
  const r = await fetch(url, {
    method: o.method ?? "GET",
    headers: o.headers ?? {},
    credentials: o.credentials ?? "include",
    ...(o.body !== undefined ? { body: o.body } : {}),
  });
  return {
    status: r.status,
    url: r.url,
    contentType: r.headers.get("content-type") ?? "",
    text: await r.text(),
  };
}

/** Text as rendered: into a shadow root, and a slot's assigned nodes, never both. */
function deepText(n: Node): string {
  if (n.nodeType === 3) return n.textContent ?? "";
  if (n.nodeType !== 1 && n.nodeType !== 11) return "";
  const el = n as Element;
  if (el.tagName === "SCRIPT" || el.tagName === "STYLE") return "";
  if (el.shadowRoot) return deepText(el.shadowRoot);
  const assigned =
    el.tagName === "SLOT" ? (el as HTMLSlotElement).assignedNodes({ flatten: true }) : [];
  return [...(assigned.length ? assigned : n.childNodes)].map(deepText).join(" ");
}

/** Each checkbox or radio (src/browser/pick.ts): its kind, state and its row's text (or the row's `label` part). */
export function pickOptions(
  els: Element[],
  a: { row: string; label: string },
): { type: "checkbox" | "radio"; checked: boolean; text: string }[] {
  return els.map((el) => {
    const r = el.closest(a.row) ?? el.parentElement;
    const t = a.label ? r?.querySelector(a.label) : r;
    const role = el.getAttribute("role");
    const input = el as { type?: string; checked?: boolean | null };
    return {
      type: input.type === "radio" || role === "radio" ? "radio" : "checkbox",
      checked: input.checked ?? el.getAttribute("aria-checked") === "true",
      text: t ? deepText(t) : "",
    };
  });
}

/** The body's visible text, cut in the page to `n` characters. */
export function bodyText(n: number): string {
  return (document.body ? document.body.innerText : "").slice(0, n);
}

/** The document's HTML, cut in the page to `n` characters. */
export function htmlCut(n: number): string {
  return (document.documentElement ? document.documentElement.outerHTML : "").slice(0, n);
}

/** The document's visibility: "visible" for the tab in front. */
export function visibility(): DocumentVisibilityState {
  return document.visibilityState;
}
