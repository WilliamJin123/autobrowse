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
