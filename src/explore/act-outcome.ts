/**
 * What a click or Enter did beyond the page's rows (WA-1468): a tab it opened, which shows a
 * moment after the act ends, and the fields the browser refused when a submit went nowhere.
 */
import type { Locator, Page } from "playwright";
import { pageCall } from "../browser/page-world.js";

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

/** Read before the act; a target not there yet reads as neither. */
export const actKind = (loc: Locator): Promise<ActKind> =>
  pageCall(loc.first(), "explore.actKind", undefined, { timeout: 500 }).catch(() => ({
    tab: false,
    submits: false,
    field: false,
  }));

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

/** After a submit: the fields that kept the form from going; none when the target went. */
export const refusedFields = (loc: Locator): Promise<RefusedField[]> =>
  pageCall(loc.first(), "explore.refused", undefined, { timeout: 500 }).catch(() => []);
