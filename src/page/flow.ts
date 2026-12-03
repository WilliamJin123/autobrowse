/** Flow step checks (src/browser/flow-steps.ts). */

/**
 * The box's shape, or "" when it takes this secret. A password: `input[type=password]`.
 * A code: a text, tel or number input that reads as a code (one-time-code, numeric, short, or named so).
 */
export function boxSaw(el: Element, box: "password" | "code"): string {
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "text").toLowerCase();
  const saw = tag === "input" ? `input[type=${type}]` : tag;
  if (tag !== "input") return saw;
  const i = el as HTMLInputElement;
  if (box === "password") return type === "password" ? "" : saw;
  if (!["text", "tel", "number"].includes(type)) return saw;
  const words = [i.name, i.id, i.getAttribute("aria-label"), i.placeholder, i.autocomplete].join(
    " ",
  );
  if (/user|email|e-mail|search|phone number/i.test(words) && !/code|otp/i.test(words))
    return `${saw} named ${JSON.stringify(words.trim())}`;
  const coded =
    i.autocomplete === "one-time-code" ||
    i.inputMode === "numeric" ||
    (i.maxLength > 0 && i.maxLength <= 12) ||
    /code|otp|pin|token|verif|2fa|mfa|passcode/i.test(words);
  return coded ? "" : `${saw} that reads as no code box`;
}

/** A file input: files go straight in, no chooser. */
export function isFileInput(el: Element): boolean {
  return el.tagName === "INPUT" && (el as HTMLInputElement).type === "file";
}
