/** DOM helpers shared by page functions; each snippet bundles only the ones it uses. */

/** The focused element, down through open shadow roots (Reddit's login, 82e5c4e). */
export function deepActive(doc: Document): Element | null {
  let at = doc.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
}

/** `el` is `node` or holds it, across shadow hosts. */
export function holds(el: Element, node: Node | null): boolean {
  for (let n = node; n; n = n.parentNode ?? (n as ShadowRoot).host ?? null)
    if (n === el) return true;
  return false;
}

/** The control (or something inside it) has focus, shadow roots included. */
export const focused = (el: Element): boolean => holds(el, deepActive(el.ownerDocument));

/**
 * What a page would change to send a value elsewhere: tag, name, id, autocomplete, form.
 * Not `type`: some login fields turn text to password on focus.
 */
export function fieldPrint(el: Element): string {
  const f = el as HTMLInputElement;
  return [f.tagName, f.name ?? "", f.id, f.autocomplete ?? "", f.form?.action ?? ""].join("\u0000");
}

/** A field's value; null for anything that holds none. */
export function fieldValue(el: Element): string | null {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  if (el instanceof HTMLSelectElement) return el.value;
  if ((el as HTMLElement).isContentEditable) return (el as HTMLElement).innerText;
  return null;
}

/** Text a person sees: `innerText` (layout-aware), trimmed; "" when none. */
export const visibleText = (el: Element): string => ((el as HTMLElement).innerText ?? "").trim();

/** A box that scrolls on its own: content past its height by `slack`, overflow-y auto or scroll. */
export const scrollsY = (el: Element, slack: number): boolean =>
  el.scrollHeight > el.clientHeight + slack && /auto|scroll/.test(getComputedStyle(el).overflowY);

/** What finds an element again: tag, role, accessible name and the rest (src/browser/locate.ts `Hints`). */
export interface ElementHints {
  nth?: number;
  tag: string;
  role: string | null;
  name: string | null;
  text: string | null;
  placeholder: string | null;
  id: string | null;
  testId: string | null;
  href: string | null;
  inputType: string | null;
}

const IMPLICIT: Record<string, string> = {
  a: "link",
  button: "button",
  select: "combobox",
  textarea: "textbox",
  option: "option",
  img: "img",
  h1: "heading",
  h2: "heading",
  h3: "heading",
  nav: "navigation",
  form: "form",
};
const INPUT_ROLES: Record<string, string> = {
  checkbox: "checkbox",
  radio: "radio",
  submit: "button",
  button: "button",
  reset: "button",
  range: "slider",
  number: "spinbutton",
  search: "searchbox",
};
const trim80 = (s: string | null | undefined): string | null =>
  (s ? s.replace(/\s+/g, " ").trim().slice(0, 80) : null) || null;

/** An element's hints, as the recorder and the marks take them. */
export function hintsOf(el: Element): ElementHints {
  const tag = el.tagName.toLowerCase();
  const inputType = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : null;
  const role =
    el.getAttribute("role") ||
    (inputType ? INPUT_ROLES[inputType] || "textbox" : IMPLICIT[tag]) ||
    null;
  const labels = (el as HTMLInputElement).labels;
  const wrap = el.closest("label");
  const label = labels?.length
    ? trim80(labels[0]?.textContent)
    : wrap
      ? trim80(wrap.textContent)
      : null;
  const name =
    trim80(el.getAttribute("aria-label")) ||
    label ||
    (tag === "button" || role === "button" || tag === "a" ? trim80(el.textContent) : null) ||
    trim80(el.getAttribute("alt")) ||
    trim80(el.getAttribute("title")) ||
    trim80(el.getAttribute("placeholder")) ||
    (inputType === "submit" ? trim80((el as HTMLInputElement).value) : null);
  // an unlabeled radio or checkbox: only its place among its kind finds it
  const nth =
    !name && (inputType === "radio" || inputType === "checkbox")
      ? [...document.querySelectorAll(`input[type=${inputType}]`)].indexOf(el)
      : -1;
  return {
    ...(nth > 0 ? { nth } : {}),
    tag,
    role,
    name,
    text: trim80(el.textContent),
    placeholder: trim80(el.getAttribute("placeholder")),
    id: el.id || null,
    testId: el.getAttribute("data-testid") || el.getAttribute("data-test") || null,
    href: tag === "a" ? el.getAttribute("href") : null,
    inputType,
  };
}

/** Every element under `root`, down through open shadow roots. */
export function* deepAll(root: Document | ShadowRoot): Generator<Element> {
  const roots: (Document | ShadowRoot)[] = [root];
  for (let r = roots.shift(); r; r = roots.shift())
    for (const el of r.querySelectorAll("*")) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
      yield el;
    }
}
