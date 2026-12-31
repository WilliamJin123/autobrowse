/** The repair snapshot (src/browser/repair.ts): interactive elements as the recorder would describe them. */

const trim = (s: string | null | undefined): string =>
  s ? s.replace(/\s+/g, " ").trim().slice(0, 60) : "";
const SEL =
  "a, button, input, select, textarea, [role], summary, dialog, [contenteditable]:not([contenteditable=false])";
// state in [..] tokens, last on the row (pageChange keys rows without them); a field's text never: `place` may have typed a secret
const TEXTLESS = /^(checkbox|radio|submit|button|reset|image|file|hidden|range|color)$/;
// a date or time holds no secret: its value shows
const DATED = /^(date|time|datetime-local|month|week)$/;

function state(e: Element, tag: string): string[] {
  const s: string[] = [];
  const i = e as HTMLInputElement;
  const aria = (n: string) => e.getAttribute(`aria-${n}`);
  if (i.checked === true || aria("checked") === "true") s.push("[checked]");
  if (i.disabled === true || aria("disabled") === "true") s.push("[disabled]");
  if (aria("expanded") === "true") s.push("[expanded]");
  if (aria("selected") === "true" || aria("pressed") === "true") s.push("[selected]");
  if (tag === "select") {
    const o = (e as HTMLSelectElement).selectedOptions?.[0];
    if (o) s.push(`[value=${trim(o.textContent).slice(0, 40)}]`);
  } else if (tag === "input" && DATED.test(i.type))
    s.push(i.value ? `[value=${i.value}]` : "[empty]");
  else if ((tag === "input" && !TEXTLESS.test(i.type)) || tag === "textarea")
    s.push(i.value ? "[filled]" : "[empty]");
  return s;
}

/** A field's label, without the text of the controls inside it (a select's options). */
function labelOf(e: Element): string {
  const l = (e as HTMLInputElement).labels?.[0];
  if (!l) return "";
  let t = "";
  for (const n of l.childNodes)
    if (n.nodeType === 3 || !(n as Element).matches?.("input, select, textarea, button"))
      t += ` ${n.textContent}`;
  return trim(t);
}

/** The nearest ancestor whose text says more than the element's own: a repeated control's row. */
function around(e: Element): string {
  const own = trim(e.textContent);
  let p = e.parentElement;
  for (let i = 0; p && i < 6 && p !== document.body; i++, p = p.parentElement) {
    const t = (p.innerText || p.textContent || "").replace(/\s+/g, " ").trim();
    if (t && t.slice(0, 60) !== own) return t.slice(0, 80);
  }
  return "";
}

/** The words a button or link shows or is named by; of a field only its label (its text may be typed). */
export function words(e: Element): string {
  const i = e as HTMLInputElement;
  const button = e.tagName === "INPUT" && /^(submit|button|reset)$/.test(i.type);
  return [
    trim(e.getAttribute("aria-label")),
    button ? trim(i.value) : /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) ? "" : trim(e.textContent),
  ].join(" ");
}

/** What a dialog says: its text, without its controls (each has its own row). */
function popText(e: Element): string {
  const parts: (string | null)[] = [];
  const w = document.createTreeWalker(e, 4);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const c = n.parentElement?.closest("button, a, select, textarea, [role=button]");
    if (!c || !e.contains(c)) parts.push(n.textContent);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
}

/**
 * Up to `max` rows, one per interactive element, in page order, through open shadow roots
 * (web-component sites put their buttons there) and editable regions (a post composer).
 */
export function snapshot(max: number): string[] {
  const out: string[] = [];
  const boxes: Element[] = [];
  const tails: string[] = [];
  const row = (e: Element) => {
    const rect = e.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const attr = (n: string) => e.getAttribute(n);
    const tag = e.tagName.toLowerCase();
    const field = tag === "input" || tag === "select" || tag === "textarea";
    const pop = tag === "dialog" || attr("role") === "dialog" || attr("role") === "alertdialog";
    // a dialog says what it asks; a select lists its options, not their fused text
    const options = tag === "select" ? (e as HTMLSelectElement).options : null;
    const text = options
      ? Array.from(options)
          .slice(0, 8)
          .map((o) => trim(o.label || o.text).slice(0, 30))
          .join("|") + (options.length > 8 ? `|+${options.length - 8}` : "")
      : pop
        ? popText(e)
        : trim(e.textContent);
    boxes.push(e);
    out.push(
      [
        tag,
        (e as HTMLElement).isContentEditable && tag !== "input" && tag !== "textarea"
          ? "editable"
          : "",
        attr("role") ? `role=${attr("role")}` : "",
        attr("type") ? `type=${attr("type")}` : "",
        e.id ? `id=${e.id}` : "",
        attr("data-testid") ? `testId=${attr("data-testid")}` : "",
        attr("aria-label") ? `aria=${trim(attr("aria-label"))}` : "",
        field && labelOf(e) ? `label=${labelOf(e)}` : "",
        attr("placeholder") ? `placeholder=${trim(attr("placeholder"))}` : "",
        text ? (tag === "select" ? "options=" : "text=") + text : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    tails.push(
      state(e, tag)
        .map((t) => ` ${t}`)
        .join(""),
    );
  };
  const visit = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll("*")) {
      if (out.length >= max) return;
      if (e.matches(SEL)) row(e);
      if (e.shadowRoot) visit(e.shadowRoot);
    }
  };
  visit(document);
  // a row that repeats (Edit in each table row) says which row it is in
  const seen: Record<string, number> = {};
  for (const r of out) seen[r] = (seen[r] || 0) + 1;
  return out.map((r, i) => {
    const b = boxes[i];
    const at = (seen[r] ?? 0) > 1 && b ? around(b) : "";
    return r + (at ? ` in=${at}` : "") + tails[i];
  });
}
