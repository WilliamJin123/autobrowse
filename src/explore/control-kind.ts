/**
 * A fill or select aimed at the wrong kind of control, refused with the real reason before any
 * act: the options a select has, "not a select", the format a date input takes (WA-1468).
 * Playwright's own errors here read as a miss ("no element matches") or a raw protocol line.
 */
import type { Locator } from "playwright";
import { pageFn } from "../browser/page-fn.js";

interface Kind {
  tag: string;
  type: string;
  /** A native select's options, by label then value. */
  options: { label: string; value: string }[] | null;
  /** A text box that opens a list (a combobox, a datalist): select may still work. */
  listy: boolean;
}

const KIND = pageFn<undefined, Kind>(`(e) => {
  const tag = e.tagName.toLowerCase();
  const type = (e.getAttribute("type") || "").toLowerCase();
  return {
    tag,
    type,
    options: tag === "select"
      ? Array.from(e.options).map((o) => ({ label: (o.label || o.text).trim(), value: o.value }))
      : null,
    listy:
      e.getAttribute("role") === "combobox" ||
      ["list", "aria-haspopup", "aria-autocomplete", "aria-controls"].some((n) => e.hasAttribute(n)),
  };
}`);

/** Input types whose value has one fixed format. */
const FORMATS: Record<string, { re: RegExp; says: string }> = {
  date: { re: /^\d{4}-\d{2}-\d{2}$/, says: "YYYY-MM-DD" },
  time: { re: /^\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/, says: "HH:MM" },
  "datetime-local": { re: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, says: "YYYY-MM-DDTHH:MM" },
  month: { re: /^\d{4}-\d{2}$/, says: "YYYY-MM" },
  week: { re: /^\d{4}-W\d{2}$/, says: "YYYY-Www" },
};

const listed = (o: { label: string; value: string }[]) => {
  const names = o.slice(0, 15).map((x) => JSON.stringify(x.label || x.value));
  return names.join(", ") + (o.length > 15 ? `, and ${o.length - 15} more` : "");
};

const kindOf = (loc: Locator, timeout: number) =>
  loc.first().evaluate(KIND, undefined, { timeout });

/** A select's value must be one of its options; a plain text box is not a select. */
export async function checkSelect(loc: Locator, value: string, timeout: number): Promise<void> {
  const k = await kindOf(loc, timeout);
  if (k.options) {
    if (!k.options.some((o) => o.label === value || o.value === value))
      throw new Error(
        `select: no option ${JSON.stringify(value)} here; options: ${listed(k.options)}`,
      );
    return;
  }
  if ((k.tag === "input" || k.tag === "textarea") && !k.listy)
    throw new Error(
      `select: this is ${k.tag === "input" ? `an input type=${k.type || "text"}` : "a textarea"}, not a select or a list; use fill`,
    );
}

/** A select takes `select`; a date or time input takes its one format. */
export async function checkFill(loc: Locator, value: string, timeout: number): Promise<void> {
  const k = await kindOf(loc, timeout);
  if (k.options)
    throw new Error(
      `fill: this is a select; use {"cmd":"select","value":…}; options: ${listed(k.options)}`,
    );
  const f = k.tag === "input" ? FORMATS[k.type] : undefined;
  if (f && value && !f.re.test(value))
    throw new Error(`fill: an input type=${k.type} takes ${f.says}; got ${JSON.stringify(value)}`);
}
