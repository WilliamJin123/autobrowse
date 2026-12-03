/**
 * The options in one region of a page (a quiz question) and the text a
 * person reads for each: what a walk's `pick` op chooses by.
 */

import type { Page } from "playwright";
import { pageCallAll } from "./page-world.js";

/** The controls a pick chooses among, chained under the region's selector. */
export const OPTIONS = "input[type=checkbox], input[type=radio], [role=checkbox], [role=radio]";
/** An option's row when the op names none: the element that holds its text. */
export const ROWS = "tr, li, label";

export interface PickOption {
  type: "checkbox" | "radio";
  checked: boolean;
  /** Its row's text, shadow roots too, spaces squashed, lower case. */
  text: string;
}

/** Case and spaces aside: how a choice and an option's text compare. */
export const squash = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Every option under `selector` (in `frame`), in page order. */
export async function optionsIn(
  page: Page,
  selector: string,
  frame: string | null | undefined,
  row: string,
  label: string | undefined,
): Promise<PickOption[]> {
  const root = frame ? page.frameLocator(frame) : page;
  const found = await pageCallAll(root.locator(selector), "doc.pickOptions", {
    row,
    label: label ?? "",
  });
  return found.map((o) => ({ ...o, text: squash(o.text) }));
}
