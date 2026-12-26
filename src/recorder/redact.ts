/**
 * Secrets never enter a recording. Two gates: the field (password inputs,
 * names that say secret) and the value (token shapes). Either one masks.
 */
const SECRET_FIELD =
  /pass(word|wd|phrase)?|secret|token|api[-_ ]?key|private|credential|otp|code|pin|ssn|cvv|cvc|card|social[ _-]?(security|insurance)|\bsin\b|\bdsn\b|\bexp\b|(\b|_)exp(iry|iration)|mm\s*\/\s*yy|valid thru|name on/i;

/** A bank field by its name: `Account number`, `routing_number`, `transitNo`, `IBAN`. Not a school's "Institution". */
const BANK_FIELD =
  /\b(account|acct|routing|transit|institution|branch|sort|bsb|aba) ?(number|num|nbr|no|code)\b|\b(iban|bsb)\b/i;
/** `accountNumber`, `bank_account_number` → words, so one pattern reads a label, an id and a JSON key. */
const words = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
export const bankName = (name: string): boolean => BANK_FIELD.test(words(name));
const secretField = (name: string): boolean => SECRET_FIELD.test(name) || bankName(name);

const SECRET_VALUES: RegExp[] = [
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/, // OpenAI / Anthropic-style
  /\bxox[abp]-[A-Za-z0-9-]{10,}\b/, // Slack
  /\bGOCSPX-[A-Za-z0-9_-]{16,}/, // Google OAuth client secret
  /\bWPL_AP\d\.[A-Za-z0-9._=+/-]{8,}/, // LinkedIn client secret
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[A-Za-z0-9_-]{40,}\b/, // long opaque strings: Cloudflare tokens, Google keys
  /(?<=[a-z][a-z0-9+.-]*:\/\/)[^\s@/:]+(?::[^\s@/]*)?(?=@)/, // credentials in a URL: a Sentry DSN, a database URL
];

export const REDACTED = "<redacted>";

export function looksLikeSecretField(hints: {
  name?: string | null;
  placeholder?: string | null;
  id?: string | null;
  inputType?: string | null;
}): boolean {
  if (hints.inputType === "password") return true;
  return [hints.name, hints.placeholder, hints.id].some((h) => h && secretField(h));
}

export function looksLikeSecretValue(value: string): boolean {
  return SECRET_VALUES.some((re) => re.test(value));
}

/** 13-19 digits, spaced or dashed as a card prints them. */
const CARD_RUN = /\b\d(?:[ -]?\d){12,18}\b/g;

/** Luhn over the digits: a card number, not an order id that happens to be long. */
function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Words only a bank form or a payout page says: beside one, an "account number" is a bank account's. */
const BANK_PAGE =
  /\btransit\b|\brouting[ _-]?(number|num|no\b)|\biban\b|\bbsb\b|direct[ _-]?deposit|bank|institution[ _-]?(number|num|no\b)/i;
/**
 * A bank number after its label, up to 24 chars of markup between: `"transitNumber":"…"`,
 * `Account number …: …`. Never digits in a word (an aria ref `[ref=e123]`, a hash) or in the next JSON key.
 */
const BANK_RUN =
  /((?:account|\bacct|routing|transit|institution)[ _-]*(?:number|num|nbr|no)(?![a-z])[^\d\n,{}\]]{0,24}?)(?<![a-z])(\d[\d -]{1,18}\d)(?![\da-z])/gi;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g;
/** IBAN's own check (ISO 13616): the letters as numbers, mod 97, is 1. */
function ibanValid(run: string): boolean {
  const s = run.replace(/ /g, "");
  let rest = 0;
  for (const c of `${s.slice(4)}${s.slice(0, 4)}`)
    for (const d of String(Number.parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
const redactBank = (text: string): string => {
  const out = text.replace(IBAN, (run) => (ibanValid(run) ? REDACTED : run));
  return BANK_PAGE.test(out) ? out.replace(BANK_RUN, `$1${REDACTED}`) : out;
};

/** Mask secret-shaped substrings in free text (a terminal transcript), and anything that reads as a card or bank number. */
export function redactText(text: string): string {
  let out = redactBank(text);
  for (const re of SECRET_VALUES)
    out = out.replace(new RegExp(re.source, `${re.flags}g`), REDACTED);
  return out.replace(CARD_RUN, (run) => (luhnValid(run.replace(/\D/g, "")) ? REDACTED : run));
}

/** Personal data in page text: an address, a phone number, a home folder, an IP, a long numeric id. */
const PII: [RegExp, string][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>"],
  // As people write them: `+1 (416) 555-0199`, `416.555.0199`, `+44 20 7946 0958`. Not SVG path
  // data, not an ISO date (`2026-09-20`).
  [
    /(?<![\w.-])(?!\d{4}-\d{2}-\d{2}(?![\w.-]))(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\d{2,4})(?:[ .-]\d{2,4}){2,3}(?![\w.-])/g,
    "<phone>",
  ],
  [/([/\\](?:Users|home)[/\\])[^/\\\s"'():]+/g, "$1<user>"],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>"],
  [/\b\d{7,}\b/g, "<id>"],
];

/** `redactText`, then addresses, phone numbers, IPs and long numeric ids. */
export function redactPii(text: string): string {
  let out = redactText(text);
  for (const [re, mark] of PII) out = out.replace(re, mark);
  return out;
}

const PII_KINDS = ["email", "phone", "home folder", "ip", "id"] as const;

/** What `redactPii` would mask in `text`, by kind and never by value: what a lint reports. */
export function personalKinds(text: string): string[] {
  const out: string[] = [];
  if (SECRET_VALUES.some((re) => re.test(text))) out.push("secret");
  if ([...text.matchAll(CARD_RUN)].some((m) => luhnValid(m[0].replace(/\D/g, ""))))
    out.push("card");
  PII.forEach(([re], i) => {
    re.lastIndex = 0;
    if (re.test(text)) out.push(PII_KINDS[i] as string);
    re.lastIndex = 0;
  });
  return out;
}

/**
 * A snapshot row of a dropdown named as a secret field shows its choice
 * (`button role=combobox id=pidlInput_expiryMonth text=01`): masked.
 */
export function redactRow(row: string): string {
  const [head, text] = row.split(/ text=(.*)$/, 2);
  const secret =
    text !== undefined && /role=combobox|^select /.test(row) && secretField(head ?? "");
  // a select (or a date input) shows its value as `[value=…]`; a secret one shows the mask
  const out = secret
    ? `${head} text=${REDACTED}`
    : secretField(row.split(/ (?:options|in)=/, 1)[0] ?? "")
      ? row.replace(/ \[value=[^\]]*\]/, ` [value=${REDACTED}]`)
      : row;
  return redactText(out);
}

const FIELD_LINE = /^(\s*)-\s*(?:'|")?(?:textbox|searchbox|combobox)\s+"([^"]*)"[^:\n]*:/;

/**
 * An aria snapshot line for a filled field reads `- textbox "Enter your
 * password": <value>`, and Stripe's frames repeat the value on a child
 * `- text:` line. A field secret by name is masked whatever the value
 * looks like (a password is not token-shaped): its own value and every
 * child line's, but its placeholder. Then the usual text pass.
 */
export function redactAria(tree: string): string {
  const out: string[] = [];
  let secretAt = -1;
  for (const line of tree.split("\n")) {
    const indent = line.length - line.trimStart().length;
    if (secretAt >= 0 && indent > secretAt) {
      out.push(
        /^\s*-\s*\/placeholder:/.test(line) ? line : `${line.slice(0, indent)}- ${REDACTED}`,
      );
      continue;
    }
    secretAt = -1;
    const m = FIELD_LINE.exec(line);
    if (m && secretField(m[2] ?? "")) {
      secretAt = (m[1] ?? "").length;
      const head = m[0];
      out.push(line.slice(head.length).trim() ? `${head} ${REDACTED}` : line);
      continue;
    }
    out.push(line);
  }
  return redactText(out.join("\n"));
}
