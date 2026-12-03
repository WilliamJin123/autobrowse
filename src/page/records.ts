/** The DOM outline a model writes a records extractor from (src/agent/records.ts). */

const SKIP = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
  "PATH",
  "LINK",
  "META",
  "HEAD",
]);
const ATTRS = ["role", "aria-label", "href", "datetime", "title", "alt", "name", "type"];
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const own = (el: Element) =>
  cut(
    [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent ?? "").trim())
      .filter(Boolean)
      .join(" "),
    80,
  );
const sig = (el: Element) => `${el.tagName}.${[...el.classList].slice(0, 3).join(".")}`;
const kept = (a: Attr) => ATTRS.includes(a.name) || a.name.startsWith("data-");

/** tag#id.class [attr="…"] "own text" */
function describe(el: Element): string {
  let s = el.tagName.toLowerCase();
  if (el.id) s += `#${cut(el.id, 40)}`;
  for (const c of [...el.classList].slice(0, 4)) s += `.${cut(c, 30)}`;
  for (const a of el.attributes)
    if (kept(a)) s += ` [${a.name}=${JSON.stringify(cut(a.value, 80))}]`;
  const t = own(el);
  return t ? `${s} ${JSON.stringify(t)}` : s;
}

/** A wrapper with nothing of its own and one child: skipped. */
const bare = (el: Element) =>
  !el.id &&
  !el.classList.length &&
  !own(el) &&
  el.children.length === 1 &&
  ![...el.attributes].some(kept);

/** The DOM as short lines, up to `chars`: tag, id, classes, selector attributes, own text; look-alike siblings folded. */
export function skeleton(chars: number): string {
  const out: string[] = [];
  let left = chars;
  const walk = (el: Element, d: number): void => {
    if (left <= 0 || SKIP.has(el.tagName)) return;
    const only = el.children[0];
    if (bare(el) && only) {
      walk(only, d);
      return;
    }
    const line = "  ".repeat(Math.min(d, 24)) + describe(el);
    out.push(line);
    left -= line.length + 1;
    const kids = [...el.children];
    for (let i = 0; i < kids.length; ) {
      let j = i;
      while (j < kids.length && sig(kids[j] as Element) === sig(kids[i] as Element)) j++;
      for (let k = i; k < Math.min(j, i + 2); k++) walk(kids[k] as Element, d + 1);
      if (j - i > 2) out.push(`${"  ".repeat(Math.min(d + 1, 24))}(+${j - i - 2} more like these)`);
      i = j;
    }
  };
  walk(document.body, 0);
  return out.join("\n");
}
