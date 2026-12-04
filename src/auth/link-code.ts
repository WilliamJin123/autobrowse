/**
 * After `creds link --text` (designs/2026-12-04-open-accounts.md): the person signs in on the phone
 * with the link's login; the site mails a code to the account's inbox. Wait for it, then text it.
 */
import type { Credential } from "credvault";
import type { CodeSource } from "./codes.js";

export type LinkCode = { code: string } | { none: "unread" | "timeout" };

/** The first emailed code newer than `since`, read for up to `windowMs`. */
export async function codeAfterLink(o: {
  source: CodeSource;
  cred: Credential;
  site: string;
  since: Date;
  windowMs: number;
  now?: () => number;
}): Promise<LinkCode> {
  const now = o.now ?? Date.now;
  if (!o.source.offers("email", o.cred)) return { none: "unread" };
  const end = o.since.getTime() + o.windowMs;
  // each get polls about 90 s; the site's name ranks its own mail first
  while (now() < end) {
    const code = await o.source.get(
      { site: o.site, kind: "email", since: o.since, prefer: [o.site] },
      o.cred,
    );
    if (code) return { code };
  }
  return { none: "timeout" };
}

/** The text that follows the link. */
export function codeText(site: string, inbox: string, got: LinkCode): string {
  if ("code" in got) return `${site} code for ${inbox}: ${got.code}`;
  return got.none === "unread"
    ? `${site}: autobrowse cannot read ${inbox}, so no code follows. Fix: autobrowse site setup gmail consent --account ${inbox}`
    : `${site}: no code came to ${inbox} in 10 min`;
}
