/** The live view's page code (src/browser/live-view.ts), in its isolated world of every frame. */

type LiveWindow = Window & {
  __abLive?: boolean;
  __abPick?: (i: number) => void;
};

type Sent =
  | {
      t: "select";
      rect: number[];
      at: number;
      options: { label: string; disabled: boolean; group: string | null }[];
    }
  | { t: "cursor"; c: string }
  | { t: "copy"; text: string };

const TEXT =
  'input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]),textarea,[contenteditable=""],[contenteditable=true]';

/** Select menus, cursor shape and copies, sent through the `binding` CDP binding; top frame only. */
export function install(binding: string): void {
  const w = window as LiveWindow;
  if (window !== window.top || w.__abLive) return;
  w.__abLive = true;
  const send = (m: Sent) => {
    try {
      (w as unknown as Record<string, (s: string) => void>)[binding]?.(JSON.stringify(m));
    } catch {}
  };
  // <select>: headless paints no popup; the viewer draws its own menu
  let open: HTMLSelectElement | null = null;
  addEventListener(
    "mousedown",
    (e) => {
      const s = e.target instanceof Element ? e.target.closest("select") : null;
      if (!s || !e.isTrusted || e.button !== 0 || s.multiple || s.size > 1 || s.disabled) return;
      e.preventDefault();
      s.focus();
      open = s;
      const r = s.getBoundingClientRect();
      send({
        t: "select",
        rect: [r.x, r.y, r.width, r.height],
        at: s.selectedIndex,
        options: [...s.options].map((o) => ({
          label: o.label || o.text,
          disabled: o.disabled,
          group:
            o.parentElement && o.parentElement.tagName === "OPTGROUP"
              ? (o.parentElement as HTMLOptGroupElement).label
              : null,
        })),
      });
    },
    true,
  );
  w.__abPick = (i) => {
    const s = open;
    open = null;
    if (!s || i < 0 || i >= s.options.length || s.selectedIndex === i) return;
    s.selectedIndex = i;
    s.dispatchEvent(new Event("input", { bubbles: true }));
    s.dispatchEvent(new Event("change", { bubbles: true }));
  };
  // cursor shape: headless draws none
  let cursor = "";
  addEventListener(
    "mousemove",
    (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      let c = getComputedStyle(t).cursor;
      if (c === "auto") c = t.closest(TEXT) ? "text" : t.closest("a[href]") ? "pointer" : "default";
      if (c !== cursor) {
        cursor = c;
        send({ t: "cursor", c });
      }
    },
    { capture: true, passive: true },
  );
  // copy and cut: what the page put on the clipboard, else the selection
  const selected = () => {
    const a = document.activeElement as HTMLInputElement | null;
    if (a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && a.type !== "password"))) {
      try {
        if (a.selectionStart != null)
          return a.value.slice(a.selectionStart, a.selectionEnd ?? undefined);
      } catch {}
    }
    return String(getSelection() || "");
  };
  for (const k of ["copy", "cut"] as const)
    addEventListener(
      k,
      (e) => {
        const sel = selected();
        let sent = false;
        const go = (text: string) => {
          if (!sent) {
            sent = true;
            send({ t: "copy", text });
          }
        };
        addEventListener(
          k,
          (e2) => {
            if (e2 === e) go((e.defaultPrevented && e.clipboardData?.getData("text/plain")) || sel);
          },
          { once: true },
        );
        setTimeout(() => go(sel), 0);
      },
      true,
    );
}

/** Choose option `i` in the select the viewer's menu stands for. */
export function pick(i: number): void {
  (window as LiveWindow).__abPick?.(i);
}

/** The page's icon links, best first: SVG, then the size nearest 32 px at or above it. */
export function iconLinks(): string[] {
  const rank = (l: HTMLLinkElement) => {
    if (/svg/i.test(l.type) || /\.svg([?#]|$)/i.test(l.href)) return 0;
    const n = (l.getAttribute("sizes") || "")
      .toLowerCase()
      .split(/\s+/)
      .map((s) => Number.parseInt(s, 10))
      .filter((x) => x > 0);
    if (!n.length) return 500;
    const up = n.filter((x) => x >= 32);
    return up.length ? Math.min(...up) - 31 : 1000 - Math.max(...n);
  };
  return [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon" i][href]')]
    .filter((l) => !l.media || matchMedia(l.media).matches)
    .sort((a, b) => rank(a) - rank(b))
    .map((l) => l.href);
}

/** Resolves after two frames, or 300 ms: a hidden tab runs no frames. */
export function painted(): Promise<void> {
  return new Promise((r) => {
    requestAnimationFrame(() => requestAnimationFrame(() => r()));
    setTimeout(r, 300);
  });
}
