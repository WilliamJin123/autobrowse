/** Proof shots (src/browser/flows/proof-shot.ts): find a comment and a title, clear what covers them. */

type Box = { x: number; y: number; w: number; h: number };
type H = HTMLElement;

/** The comment (by `ref`, else by `snippet`) and the title: boxes in page pixels, their words, the page size. */
export function find(a: { ref: string | null; snippet: string | null }): {
  comment: Box | null;
  title: Box | null;
  titleText: string | null;
  text: string | null;
  page: { w: number; h: number };
} {
  const at = (el: Element | null | undefined): Box | null => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width && r.height
      ? { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }
      : null;
  };
  const union = (bs: (Box | null)[]): Box | null => {
    const ok = bs.filter((b): b is Box => !!b);
    if (!ok.length) return null;
    const x = Math.min(...ok.map((b) => b.x));
    const y = Math.min(...ok.map((b) => b.y));
    const r = Math.max(...ok.map((b) => b.x + b.w));
    const bt = Math.max(...ok.map((b) => b.y + b.h));
    return { x, y, w: r - x, h: bt - y };
  };
  const fold = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
  let el: Element | null = null;
  let box: Box | null = null;
  if (a.ref) {
    const old = document.getElementById(`thing_${a.ref}`);
    if (old) {
      el = old.querySelector(":scope > .entry") || old;
      box = at(el);
    }
    const sh = !el && document.querySelector(`shreddit-comment[thingid="${a.ref}"]`);
    if (sh) {
      el = sh;
      const parts = [...sh.children].filter((k) =>
        /^(commentMeta|comment|commentAvatar)$/.test(k.getAttribute("slot") || ""),
      );
      box = union(parts.map(at)) || at(sh);
    }
  }
  if (!el && a.snippet) {
    let best: { c: H; len: number } | null = null;
    for (const c of document.querySelectorAll<H>("p, span, div, article, li, section")) {
      const t = fold(c.innerText).toLowerCase();
      if (t.length < a.snippet.length || !t.includes(a.snippet)) continue;
      if (!best || t.length < best.len) best = { c, len: t.length };
    }
    if (best) {
      el = best.c.closest('article, li, [class*="comment" i]') || best.c;
      box = at(el) || at(best.c);
    }
  }
  const t = document.querySelector<H>(
    '#siteTable .thing.link a.title, shreddit-post h1, h1[slot="title"], [slot="title"], [data-test-id="main-feed-activity-card__commentary"], h1',
  );
  return {
    comment: box,
    title: at(t),
    titleText: fold(t ? t.innerText : document.title).slice(0, 300) || null,
    text: el ? fold((el as H).innerText).slice(0, 500) : null,
    page: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
  };
}

/** Hide fixed and sticky layers that cover a fifth of the view or read as a modal, cookie or sign-in bar. */
export function uncover(): void {
  const vw = innerWidth;
  const vh = innerHeight;
  for (const el of document.querySelectorAll<H>("body *")) {
    const s = getComputedStyle(el);
    if (s.position !== "fixed" && s.position !== "sticky") continue;
    const r = el.getBoundingClientRect();
    if (
      r.width * r.height > vw * vh * 0.2 ||
      /modal|consent|cookie|sign-in|signin|banner/i.test(`${el.className} ${el.id}`)
    )
      el.style.setProperty("display", "none", "important");
  }
  document.documentElement.style.setProperty("overflow", "auto", "important");
  document.body.style.setProperty("overflow", "auto", "important");
}

type OverBox = { sel: string; left: number; right: number; width: number; text?: string };

/** tag#id, or tag.class.class: enough to find it. */
function selOf(el: Element): string {
  const s = el.tagName.toLowerCase();
  if (el.id) return `${s}#${el.id}`;
  const cls = [...el.classList].slice(0, 2);
  return cls.length ? `${s}.${cls.join(".")}` : s;
}

const clips = (el: Element) => /(hidden|clip|auto|scroll)/.test(getComputedStyle(el).overflowX);

/** A parent clips it sideways. */
function clipped(el: Element): boolean {
  for (
    let p = el.parentElement;
    p && p !== document.body && p !== document.documentElement;
    p = p.parentElement
  )
    if (clips(p)) return true;
  return false;
}

/** Boxes past the viewport's sides (outermost only) and text cut by its own box (src/browser/page-proof.ts). */
export function overflowBoxes(): {
  pageWidth: number;
  viewport: number;
  over: OverBox[];
  cut: OverBox[];
} {
  const vw = document.documentElement.clientWidth;
  const words = (el: HTMLElement) => (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const over: OverBox[] = [];
  const cut: OverBox[] = [];
  const seen = new Set<Element>();
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "contents") continue;
    if ((r.right > vw + 1 || r.left < -1) && !clipped(el)) {
      let inner = false;
      for (let p = el.parentElement; p; p = p.parentElement)
        if (seen.has(p)) {
          inner = true;
          break;
        }
      if (!inner) {
        seen.add(el);
        over.push({
          sel: selOf(el),
          left: Math.round(r.left),
          right: Math.round(r.right),
          width: Math.round(r.width),
        });
      }
    }
    const hasText = [...el.childNodes].some(
      (n) => n.nodeType === 3 && (n.textContent ?? "").trim(),
    );
    if (hasText && clips(el) && el.scrollWidth > el.clientWidth + 1)
      cut.push({
        sel: selOf(el),
        left: Math.round(r.left),
        right: Math.round(r.right),
        width: Math.round(r.width),
        text: words(el as HTMLElement),
      });
  }
  return { pageWidth: document.documentElement.scrollWidth, viewport: vw, over, cut };
}
