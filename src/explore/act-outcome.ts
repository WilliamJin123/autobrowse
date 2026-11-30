/**
 * What a click or Enter did beyond the page's rows (WA-1468): a tab it opened, which shows a
 * moment after the act ends, and the fields the browser refused when a submit went nowhere.
 */
import type { Locator, Page } from "playwright";
import { pageFn } from "../browser/page-fn.js";

/** How long after a click on a new-tab link the tab may take to show. */
export const TAB_MS = 1_500;

export interface ActKind {
  /** A link or form that targets another window. */
  tab: boolean;
  /** A submit button of a form the browser checks. */
  submits: boolean;
  /** A text field of such a form: Enter there submits it. */
  field: boolean;
}

const KIND = pageFn<undefined, ActKind>(`(e) => {
  const a = e.closest("a[href]");
  const form = e.form || e.closest("form");
  const tag = e.tagName;
  const type = (e.getAttribute("type") || "").toLowerCase();
  const submit =
    (tag === "BUTTON" && (type === "" || type === "submit")) ||
    (tag === "INPUT" && (type === "submit" || type === "image"));
  const away = /^_(self|top|parent)$/i;
  return {
    tab: (!!a && !!a.target && !away.test(a.target)) || (!!form && submit && !!form.target && !away.test(form.target)),
    submits: !!form && !form.noValidate && submit,
    field: !!form && !form.noValidate && tag === "INPUT" && !submit,
  };
}`);

/** Read before the act; a target not there yet reads as neither. */
export const actKind = (loc: Locator): Promise<ActKind> =>
  loc
    .first()
    .evaluate(KIND, undefined, { timeout: 500 })
    .catch(() => ({ tab: false, submits: false, field: false }));

/** Resolves when the tab the act opens shows, or after TAB_MS; call before the act. */
export function tabWaiter(page: Page, timeout: number): () => Promise<void> {
  const next = page
    .context()
    .waitForEvent("page", { timeout: timeout + TAB_MS })
    .then((p) => p.waitForLoadState("domcontentloaded", { timeout: TAB_MS }))
    .catch(() => undefined);
  return () =>
    Promise.race([next, new Promise<void>((r) => setTimeout(r, TAB_MS))]).then(() => undefined);
}

export interface RefusedField {
  field: string;
  message: string;
}

const REFUSED = pageFn<undefined, RefusedField[]>(`(e) => {
  const form = e.form || e.closest("form");
  if (!form) return [];
  const out = [];
  for (const f of Array.from(form.elements)) {
    if (!f.willValidate || f.validity.valid) continue;
    const label = f.labels && f.labels[0] ? f.labels[0].textContent.replace(/\\s+/g, " ").trim() : "";
    const field = label || f.getAttribute("aria-label") || f.name || f.placeholder || f.id || f.type;
    out.push({ field: field.slice(0, 80), message: f.validationMessage.slice(0, 160) });
    if (out.length >= 5) break;
  }
  return out;
}`);

/** After a submit: the fields that kept the form from going; none when the target went. */
export const refusedFields = (loc: Locator): Promise<RefusedField[]> =>
  loc
    .first()
    .evaluate(REFUSED, undefined, { timeout: 500 })
    .catch(() => []);
