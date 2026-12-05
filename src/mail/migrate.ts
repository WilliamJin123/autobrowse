/**
 * One-time move to v2 (designs/2026-12-04-email-codes.md, "Migration"): the old `inbox: "web"`
 * field and the `MAIL_FORWARDS` setting become each account's `mail` list. The only reader of both.
 */
import { z } from "zod";
import { type Identity, identitySchema } from "../auth/identities.js";
import { parseForwards } from "./forwards.js";
import type { MailSpec } from "./source.js";

export { FORWARDS_ENV, FORWARDS_SETTING, legacyForwards, parseForwards } from "./forwards.js";

/** Its own Gmail: reads (a live token, the Workspace), dead (a token that fails: a deleted account), none. */
export type GmailState = "reads" | "dead" | "none";

export interface MigrateOptions {
  gmail(address: string): GmailState;
}

const oldShape = z.looseObject({
  inbox: z.string().optional(),
  mail: z.array(z.looseObject({ via: z.string() })).optional(),
});

/**
 * The records with `mail` set and `inbox` gone: its signed-in mailbox, its own Gmail, its forward.
 * A record that has `mail` keeps it. Nothing to name and no dead token: `mail` stays off, so a later
 * consent gives it `gmail-api` by default. Takes the raw records: `inbox` is not kept by every reader.
 */
export function migrateMail(
  records: readonly unknown[],
  forwards: string | undefined,
  o: MigrateOptions,
): Identity[] {
  const fwd = parseForwards(forwards);
  return records.map((raw) => {
    const { inbox } = oldShape.parse(raw);
    const { inbox: _, ...id } = identitySchema.parse(raw);
    if (id.mail) return id;
    const a = id.address.toLowerCase();
    const gmail = o.gmail(a);
    const mail: MailSpec[] = [];
    if (inbox === "web" && id.profile) mail.push({ via: "outlook-web", profile: id.profile });
    if (gmail === "reads") mail.push({ via: "gmail-api" });
    const to = fwd.get(a);
    if (to && to !== a) mail.push({ via: "forward", inbox: to });
    // `[]` pins "nothing reads it" (a deleted account), so `accounts list` says so
    return mail.length || gmail === "dead" ? { ...id, mail } : id;
  });
}

const named = (s: MailSpec) => {
  const arg = s.profile ?? s.inbox;
  return typeof arg === "string" ? `${s.via}(${arg})` : s.via;
};

/** One line per account whose sources change; a warning for each forward with no home in v2. */
export function mailDiff(
  before: readonly unknown[],
  after: readonly Identity[],
  forwards: string | undefined,
): string[] {
  const lines: string[] = [];
  after.forEach((id, i) => {
    const old = oldShape.parse(before[i] ?? {});
    const was = old.mail
      ? old.mail.map(named).join(", ") || "(none)"
      : old.inbox
        ? `inbox: ${old.inbox}`
        : "(default)";
    const now = id.mail ? id.mail.map(named).join(", ") || "(none)" : "(default)";
    if (was === now) return;
    lines.push(`${id.address}: ${was} → ${now}`);
  });
  const known = new Set(after.map((i) => i.address.toLowerCase()));
  for (const [from, to] of parseForwards(forwards)) {
    if (from === "*")
      lines.push(
        `warning: "*=${to}" (every other address) has no v2 form: accounts add <address> --mail forward:${to}`,
      );
    else if (!known.has(from))
      lines.push(
        `warning: ${from}=${to} names no account: accounts add ${from} --mail forward:${to}`,
      );
  }
  return lines;
}
