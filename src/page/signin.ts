/** Sign-in page reads (src/auth/page-login.ts, src/auth/sites.ts). */

export interface PageField {
  i: number;
  name: string | null;
  placeholder: string | null;
  id: string | null;
  inputType: string;
  autocomplete: string;
  /** The box's maxlength; -1 when unset (1: one digit of a split code). */
  maxLength: number;
  /** Index of its form on the page; -1 outside one. */
  form: number;
  /** Its label's words, for a box whose name says something else (SuccessFactors: "Email Address" is `userName`). */
  label?: string | null;
}

const SKIP = ["hidden", "submit", "button", "checkbox", "radio", "file", "image", "reset"];

/**
 * Marks each visible, editable input by index (`mark`=`i`); returns their words.
 * An open dialog that holds a password box is the sign-in: only its inputs count, not the form it covers (SuccessFactors
 * opens "Sign In" over a sign-up form).
 */
export function fields(mark: string): PageField[] {
  for (const e of document.querySelectorAll(`[${mark}]`)) e.removeAttribute(mark);
  const shown = (e: Element) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const forms = [...document.forms];
  const out: PageField[] = [];
  const dialog = [
    ...document.querySelectorAll("dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]"),
  ].findLast((d) => [...d.querySelectorAll("input[type=password]")].some(shown));
  for (const e of (dialog ?? document).querySelectorAll("input")) {
    if (e.disabled || e.readOnly || SKIP.includes(e.type) || !shown(e)) continue;
    const i = out.length;
    e.setAttribute(mark, String(i));
    out.push({
      i,
      name: e.name || null,
      placeholder: e.placeholder || null,
      id: e.id || null,
      inputType: e.type,
      autocomplete: (e.getAttribute("autocomplete") || "").toLowerCase(),
      maxLength: e.maxLength,
      form: e.form ? forms.indexOf(e.form) : -1,
      label:
        (e.labels?.[0]?.textContent || e.getAttribute("aria-label") || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 80) || null,
    });
  }
  return out;
}

/** Marks the submit control of field `i`'s form (`mark`="submit"); false: none shows. */
export function markSubmit(a: { mark: string; i: number }): boolean {
  const f = document.querySelector<HTMLInputElement>(`[${a.mark}="${a.i}"]`)?.form;
  if (!f) return false;
  const shown = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const b = [
    ...f.querySelectorAll("button[type=submit],input[type=submit],button:not([type])"),
  ].find(shown);
  if (!b) return false;
  b.setAttribute(a.mark, "submit");
  return true;
}

/** Perplexity's session endpoint: someone is signed in. */
export async function perplexitySignedIn(): Promise<boolean> {
  try {
    const j = (await (await fetch("/api/auth/session")).json()) as { user?: unknown } | null;
    return Boolean(j?.user);
  } catch {
    return false;
  }
}
