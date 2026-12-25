/**
 * Which account a site's work runs as: the person's policy, and the stored credential behind an
 * address. Apart from `wire.ts` so a caller that only asks this loads no site.
 */
import type { CredentialStore } from "credvault";
import {
  DEFAULT_PURPOSE,
  type Identity,
  type IdentityProvider,
  identityAt,
  identityFor,
} from "../auth/identities.js";
import type { SetupStep, SiteApi } from "./types.js";

/** Which identity provider a site's consent signs in with: the consent flow's own site (`google/oauth-consent`). */
export function consentProviderOf(s: SiteApi): IdentityProvider | null {
  if (s.via) return s.via;
  const consent = s.setup.find((st) => "oauth" in st.how);
  const spec = consent && "oauth" in consent.how ? consent.how.oauth : null;
  const at = spec && "flow" in spec.consent ? spec.consent.flow.split("/")[0] : null;
  return at === "google" || at === "microsoft" ? at : null;
}

/**
 * The account for a site or step from the person's policy: the one for its
 * purpose at the provider its consent uses. A site with its own logins
 * (LinkedIn, Meta) takes the account for its purpose at any provider, so
 * Wren's work never falls to whoever the site's own credential is (a
 * person's own account, once). Null when no account is set up.
 */
export async function accountForSite(
  identities: readonly Identity[],
  s: SiteApi,
  step?: SetupStep,
): Promise<string | null> {
  return policyAccount(identities, s, step);
}

/** `accountForSite`, for a caller that cannot wait (the `needs` rows). */
export function policyAccount(
  identities: readonly Identity[],
  s: SiteApi,
  step?: SetupStep,
): string | null {
  const at = consentProviderOf(s);
  const purpose = step?.purpose ?? s.purpose ?? DEFAULT_PURPOSE;
  return (
    (at ? identityAt(identities, at, purpose) : identityFor(identities, purpose))?.address ?? null
  );
}

/** The `<site>@<label>` (or `<site>-<label>`) credential name whose username is `account`; the site's own when it matches. */
export async function profileOf(
  credentials: CredentialStore,
  site: string,
  account: string,
): Promise<string | null> {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const own = await credentials.get(site);
  if (own && same(own.username, account)) return site;
  // An inbox that is its own account: `google@will@a.com`.
  const named = `${site}@${account.trim().toLowerCase()}`;
  const byName = await credentials.get(named);
  if (byName && same(byName.username, account)) return named;
  const mine: Array<[string, NonNullable<Awaited<ReturnType<CredentialStore["get"]>>>]> = [];
  for (const name of await credentials.list()) {
    if (!name.startsWith(`${site}@`)) continue;
    const c = await credentials.get(name);
    if (!c) continue;
    if (same(c.username, account)) return name;
    mine.push([name, c]);
  }
  // A handle login (X's `itswilljin`) is the account whose mail it gets: one match only.
  const byInbox = mine.filter(([, c]) => c.codesInbox && same(c.codesInbox, account));
  if (byInbox.length) return byInbox.length === 1 ? (byInbox[0]?.[0] ?? null) : null;
  // the site's own handle login (npm's), when no labeled login claims the inbox
  return own?.codesInbox && same(own.codesInbox, account) ? site : null;
}

/**
 * The username of a credential the caller named as the account: the site's
 * own (`linkedin`) or one of its `site@label` logins. Null for
 * anything else, which is then an address.
 */
export async function usernameOf(
  credentials: CredentialStore,
  site: string,
  name: string,
): Promise<string | null> {
  const n = name.trim().toLowerCase();
  if (n !== site && !n.startsWith(`${site}@`)) return null;
  return (await credentials.get(n))?.username ?? null;
}
