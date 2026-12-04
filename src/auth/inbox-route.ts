/**
 * Where an address's mail is read (designs/2026-12-04-email-codes.md). One seam for every code
 * read: `--codes`, `<site>.code`, `code@<address>`, sign-ins. `to`: the address itself when its
 * mail lands in another inbox (a forward), so a shared inbox gives only that address's mail.
 */
import { gmailOAuth } from "../sites/gmail.js";
import { accountEnv } from "../sites/oauth.js";

export interface InboxRoute {
  /** The inbox to read. */
  read: string;
  /** Only mail sent to this address; null when `read` is the address's own inbox. */
  to: string | null;
  /** Where to read when `read` fails this poll (a signed-in mailbox that is busy or signed out). */
  or?: InboxRoute;
}

export interface RouteOptions {
  env: (name: string) => string | undefined;
  workspaceDomain: string | null;
  /** `MAIL_FORWARDS`: address → the inbox it forwards to; `*` → the inbox for every other address. */
  forwards: ReadonlyMap<string, string>;
  /** Address → the login whose signed-in mailbox holds its mail (accounts.json `inbox: "web"`). */
  web?: ReadonlyMap<string, string>;
}

/** A `read` that names a signed-in mailbox, not an inbox address: `web:outlook@uw`. */
const WEB = "web:";
export const webRead = (login: string): string => `${WEB}${login}`;
/** The login a `read` names, or null for a token-read inbox. */
export const webLogin = (read: string): string | null =>
  read.startsWith(WEB) ? read.slice(WEB.length) : null;

/** `a@x.com=b@gmail.com;*=dump@gmail.com` (`,` also splits); addresses lowercased. */
export function parseForwards(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of (raw ?? "").split(/[;,]/)) {
    const [from, to] = pair.split("=").map((s) => s.trim().toLowerCase());
    if (!from || !to) continue;
    if (!to.includes("@") || (from !== "*" && !from.includes("@")))
      throw new Error(`MAIL_FORWARDS: "${pair.trim()}" is not <address>=<inbox>`);
    out.set(from, to);
  }
  return out;
}

/** The address has a reader of its own: a consented Gmail token, or the Workspace domain. */
export function ownInbox(address: string, o: Omit<RouteOptions, "forwards">): boolean {
  if (o.env(accountEnv(gmailOAuth.refreshToken, address))) return true;
  const domain = address.split("@")[1]?.toLowerCase();
  return Boolean(o.workspaceDomain && domain === o.workspaceDomain.toLowerCase());
}

/**
 * Its signed-in mailbox first (all its mail lands there; a forward can drop some: WA-1583), then
 * a forward named for it, then its own inbox, then `*`; null: nothing reads it.
 */
export function inboxRoute(address: string, o: RouteOptions): InboxRoute | null {
  const a = address.trim().toLowerCase();
  const login = o.web?.get(a);
  if (login) {
    const { web: _, ...rest } = o;
    const or = inboxRoute(a, rest);
    return { read: webRead(login), to: null, ...(or ? { or } : {}) };
  }
  const fwd = o.forwards.get(a);
  if (fwd && fwd !== a) return { read: fwd, to: a };
  if (ownInbox(a, o)) return { read: a, to: null };
  const dump = o.forwards.get("*");
  return dump && dump !== a ? { read: dump, to: a } : null;
}

/** What to say when nothing reads `address`. */
export const noRoute = (address: string): string =>
  `${address}: no inbox here reads it. Forward its mail to an inbox with a token and add MAIL_FORWARDS (autobrowse settings set mailForwards "${address}=<inbox>"), or connect its Gmail (autobrowse site setup gmail consent --account ${address})`;
