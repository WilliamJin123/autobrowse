/** Explore (src/explore/*.ts): what an act reads off its target before and after. */
import { type ElementHints, hintsOf } from "./dom.js";

/** What an act on `e` may do: open a tab, submit a form, or submit on Enter from a field. */
export function actKind(e: Element): { tab: boolean; submits: boolean; field: boolean } {
  const a = e.closest<HTMLAnchorElement>("a[href]");
  const form = (e as HTMLInputElement).form || e.closest("form");
  const tag = e.tagName;
  const type = (e.getAttribute("type") || "").toLowerCase();
  const submit =
    (tag === "BUTTON" && (type === "" || type === "submit")) ||
    (tag === "INPUT" && (type === "submit" || type === "image"));
  const away = /^_(self|top|parent)$/i;
  return {
    tab:
      (!!a && !!a.target && !away.test(a.target)) ||
      (!!form && submit && !!form.target && !away.test(form.target)),
    submits: !!form && !form.noValidate && submit,
    field: !!form && !form.noValidate && tag === "INPUT" && !submit,
  };
}

/** After a submit: up to 5 fields of `e`'s form that kept it from going, with the browser's words. */
export function refused(e: Element): { field: string; message: string }[] {
  const form = (e as HTMLInputElement).form || e.closest("form");
  if (!form) return [];
  const out: { field: string; message: string }[] = [];
  for (const f of Array.from(form.elements) as HTMLInputElement[]) {
    if (!f.willValidate || f.validity.valid) continue;
    const label = f.labels?.[0]?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const field =
      label || f.getAttribute("aria-label") || f.name || f.placeholder || f.id || f.type;
    out.push({ field: field.slice(0, 80), message: f.validationMessage.slice(0, 160) });
    if (out.length >= 5) break;
  }
  return out;
}

/** A control's tag, type, a select's options, and whether a text box opens a list. */
export function control(e: Element): {
  tag: string;
  type: string;
  options: { label: string; value: string }[] | null;
  listy: boolean;
} {
  const tag = e.tagName.toLowerCase();
  return {
    tag,
    type: (e.getAttribute("type") || "").toLowerCase(),
    options:
      tag === "select"
        ? Array.from((e as HTMLSelectElement).options).map((o) => ({
            label: (o.label || o.text).trim(),
            value: o.value,
          }))
        : null,
    listy:
      e.getAttribute("role") === "combobox" ||
      ["list", "aria-haspopup", "aria-autocomplete", "aria-controls"].some((n) =>
        e.hasAttribute(n),
      ),
  };
}

/** Box and style only (Playwright's own `isVisible` rule), for all matches in one call. */
export function shown(els: Element[]): boolean[] {
  return els.map((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden";
  });
}

/** The nearest ancestor whose text says more than `e`'s own (a table row, a card), cut to `max`. */
export function around(e: Element, max: number): string | null {
  const own = (e.textContent || "").replace(/\s+/g, " ").trim();
  let p = e.parentElement;
  for (let i = 0; p && i < 6 && p !== document.body; i++, p = p.parentElement) {
    const t = (p.innerText || p.textContent || "").replace(/\s+/g, " ").trim();
    if (t && t !== own) return t.slice(0, max);
  }
  return null;
}

/** `e`'s outer HTML, whitespace folded, cut to `max`. */
export function htmlOf(e: Element, max: number): string {
  return e.outerHTML.replace(/\s+/g, " ").slice(0, max);
}

/** Resolves once the DOM stays unchanged for `still` ms, or after `cap` ms. */
export function quiet(a: { still: number; cap: number }): Promise<boolean> {
  return new Promise((done) => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      o.disconnect();
      clearTimeout(t);
      clearTimeout(cap);
      done(true);
    };
    const o = new MutationObserver(() => {
      clearTimeout(t);
      t = setTimeout(end, a.still);
    });
    o.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    t = setTimeout(end, a.still);
    const cap = setTimeout(end, a.cap);
  });
}

/** Every button's words on the page, up to 300. */
export function buttonLabels(): string[] {
  return [
    ...document.querySelectorAll<HTMLInputElement>(
      "button,[role=button],input[type=submit],input[type=button]",
    ),
  ]
    .map((e) => e.innerText || e.value || e.getAttribute("aria-label") || "")
    .filter(Boolean)
    .slice(0, 300);
}

/** What a press on `e` says: its shown words, a value, else its aria-label. */
export function pressText(e: Element): string {
  return (
    (e as HTMLElement).innerText ||
    (e as HTMLInputElement).value ||
    e.getAttribute("aria-label") ||
    ""
  );
}

/** `e` has focus, or holds the focused element. */
export function holdsFocus(e: Element): boolean {
  const at = e.ownerDocument.activeElement;
  return e === at || e.contains(at);
}

/**
 * Paste `t` into what has focus in `e`'s document (src/explore/paste.ts): a paste event,
 * then the browser's own insert if no handler took it. "frame": the caller inserts by keys.
 */
export function paste(e: Element, t: string): "editor" | "insert" | "frame" | "none" | "secret" {
  let doc = e.ownerDocument;
  let el = doc.activeElement as HTMLElement | null;
  // same-origin frames: down to the focused control
  while (el instanceof HTMLIFrameElement && el.contentDocument) {
    doc = el.contentDocument;
    el = doc.activeElement as HTMLElement | null;
  }
  if (el instanceof HTMLIFrameElement) return "frame";
  if (!el || el === doc.body) return "none";
  if (
    el instanceof HTMLInputElement &&
    (el.type === "password" || el.autocomplete === "one-time-code")
  )
    return "secret";
  const data = new DataTransfer();
  data.setData("text/plain", t);
  const ev = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
  if (!el.dispatchEvent(ev)) return "editor";
  return doc.execCommand("insertText", false, t) ? "insert" : "frame";
}

/** The page's text no longer holds `text`. */
export function textGone(text: string): boolean {
  return !document.body?.innerText.includes(text);
}

/** Text inputs a billing fill may set: each tagged `data-ab-billing`=i, with its words and value. */
export function billingFields(): { i: number; label: string; value: string }[] {
  const skip = /^(hidden|password|checkbox|radio|submit|button|file|search|number)$/;
  const out: { i: number; label: string; value: string }[] = [];
  let i = 0;
  for (const el of document.querySelectorAll("input")) {
    if (skip.test(el.type) || el.disabled || el.readOnly) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const label = [
      el.type,
      el.name,
      el.id,
      el.autocomplete,
      el.placeholder,
      el.getAttribute("aria-label"),
      el.labels?.[0] ? el.labels[0].innerText : "",
    ].join(" ");
    el.setAttribute("data-ab-billing", String(i));
    out.push({ i: i++, label, value: el.value });
  }
  return out;
}

/** The sign-in name the page shows, when the site filled it (no typing). */
export function username(): string | null {
  const sel =
    'input[autocomplete~="username"],input[type="email"],input[name*="user" i],input[name*="email" i],input[name*="login" i],input[id*="user" i],input[id*="email" i]';
  for (const e of document.querySelectorAll<HTMLInputElement>(sel))
    if (e.type !== "password" && e.value) return e.value;
  return null;
}

/** Inline scripts, and same-origin and CDN script files (40 files, 4 MB each, at most). */
export async function scripts(): Promise<{ src: string; text: string }[]> {
  const out: { src: string; text: string }[] = [];
  let n = 0;
  for (const s of document.querySelectorAll("script:not([src])")) {
    const t = s.textContent || "";
    if (t.length > 40) out.push({ src: `inline #${++n}`, text: t.slice(0, 4_000_000) });
  }
  const srcs = [
    ...new Set([...document.querySelectorAll<HTMLScriptElement>("script[src]")].map((s) => s.src)),
  ].slice(0, 40);
  await Promise.all(
    srcs.map(async (src) => {
      try {
        const r = await fetch(src, { credentials: "omit" });
        if (r.ok) out.push({ src, text: (await r.text()).slice(0, 4_000_000) });
      } catch {
        // a file the page cannot fetch is left out
      }
    }),
  );
  return out;
}

const CODE_WORDS =
  /\b(one[- ]?time|otp|passcode|pass code|verification|security code|confirmation code|sign[- ]?in code|login code|enter (the )?code|6[- ]digit|code)\b/i;
const NOT_CODE =
  /promo|coupon|discount|gift|referral|invite|zip|postal|area code|country|captcha|voucher/i;

/** An empty, visible one-time-code field: its hints and what labels it (WA-1572). */
export function codeField(): { hints: ElementHints; label: string } | null {
  for (const e of document.querySelectorAll<HTMLInputElement>("input")) {
    const type = (e.getAttribute("type") || "text").toLowerCase();
    if (!["text", "tel", "number", "password", ""].includes(type) || e.value || e.disabled)
      continue;
    const r = e.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || getComputedStyle(e).visibility === "hidden") continue;
    const label = [
      e.getAttribute("autocomplete") === "one-time-code" ? "one-time code" : "",
      e.getAttribute("aria-label"),
      e.getAttribute("placeholder"),
      e.name,
      e.id,
      e.labels?.[0]?.textContent,
    ]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!label || !CODE_WORDS.test(label) || NOT_CODE.test(label)) continue;
    return { hints: hintsOf(e), label: label.slice(0, 80) };
  }
  return null;
}
