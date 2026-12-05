/**
 * `@william_jin/autobrowse/email`: the one call for an emailed code or link
 * (designs/2026-12-04-email-codes.md, v2). Name the address the form used; its sources (a token,
 * a forward, its signed-in mailbox) are this install's. Not `./mail`: that piece stays pure
 * (test/pieces.test.ts), and this entry loads the app's settings.
 */
import type { CodeQuery, LinkQuery, Mailbox, MailRow } from "./mailbox.js";
import type { SourceResult } from "./race.js";
import type { MailSpec } from "./source.js";

export {
  type CodeQuery,
  type LinkQuery,
  type Mailbox,
  type MailboxDeps,
  MailMiss,
  type MailRow,
  mailbox,
} from "./mailbox.js";
export { codeOf, extractCode, linksOf, pickCode, pickLink } from "./match.js";
export { raceSources, type SourceResult } from "./race.js";
export { defaultMail, mailSpecs, noMail, parseSpec, SOURCE_KINDS, sourceOf } from "./registry.js";
export type { MailSource, MailSpec, SourceContext, SourceKind } from "./source.js";

/** A caller's own mailbox (tests, another install); default: this install's settings. */
interface On {
  box?: Mailbox;
}
const boxOf = async (o: On): Promise<Mailbox> =>
  o.box ?? (await import("../app/services-mail.js")).localMailbox();

/** The code mailed to `address` after `since`; throws `MailMiss` (each source's result) after `timeoutMs`. */
export async function emailCode(address: string, q: CodeQuery & On): Promise<string> {
  return (await boxOf(q)).code(address, q);
}

/** The verify link mailed to `address` after `since`, on `host` when given; throws `MailMiss` after `timeoutMs`. */
export async function emailLink(address: string, q: LinkQuery & On): Promise<string> {
  return (await boxOf(q)).link(address, q);
}

/** Every source read once: the mail after `since`, each row with the source that read it. */
export async function emailMail(
  address: string,
  q: { since: Date } & On,
): Promise<{ mails: MailRow[]; sources: SourceResult[] }> {
  return (await boxOf(q)).mail(address, q);
}

/** The address's sources, in the order its account names them (or its default). */
export async function mailSources(address: string, o: On = {}): Promise<MailSpec[]> {
  return (await boxOf(o)).specs(address);
}
