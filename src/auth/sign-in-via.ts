/**
 * A site's first sign-in through a provider, kept (WA-1486, designs/2026-11-25-live-view.md
 * §Logins by account). A session for a site with no login of its own signs in with a stored
 * provider account's passkey (a "Continue with Google" popup): the site then signs in via that
 * provider as that account, so its next session opens in that account's profile.
 */
import type { Credential, CredentialInput, CredentialStore } from "credvault";
import type { SignInChoices } from "../browser/live-view.js";
import { accountsOn } from "./accounts.js";
import { PROVIDERS, type Provider } from "./providers.js";

/**
 * `had` (null: none), signing in through `via` as `address`. A stored password stays: the provider
 * becomes the second way in. Else nothing of the old login stays. Made from `had` as it was read,
 * so a password stored since is not written over.
 */
export function signsInVia(
  had: Credential | null,
  o: { via: NonNullable<Credential["via"]>; address: string; url?: string | undefined },
): CredentialInput {
  const url = o.url ? { url: o.url } : {};
  if (had?.password) return { ...had, via: o.via, codesInbox: o.address, ...url };
  const none = Object.fromEntries(Object.keys(had ?? {}).map((f) => [f, undefined]));
  return { ...had, ...none, username: o.address, via: o.via, ...url };
}

/** The line to log when it stored one; null when nothing changed. Never overwrites. */
export async function keepSignInVia(
  store: Pick<CredentialStore, "get" | "put">,
  /** The site's credential key (`credentialFor(SITE_LOGINS, site)`). */
  site: string,
  /** The store key of the account whose passkey signed (`google@wren`). */
  owner: string,
): Promise<string | null> {
  const provider = PROVIDERS.find((p) => owner === p || owner.startsWith(`${p}@`));
  // a provider's own session (google, gmail → google, google@wren) is no site of its
  if (!provider || site === provider || site.startsWith(`${provider}@`)) return null;
  // a read that fails writes nothing
  const had = await store.get(site).catch(() => undefined);
  if (had !== null) return null;
  const by = await store.get(owner).catch(() => null);
  if (!by?.username) return null;
  await store.put(site, { username: by.username, via: provider });
  return `${site} signs in via ${provider} as ${by.username}: its next session opens in that account's profile`;
}

/**
 * The live view's account button (part 2): on a provider's own sign-in page, that provider's
 * stored accounts, names only. The session's own account first: its key (`google@wren`), else
 * the account its site signs in `via`. Null off a provider page.
 */
export async function signInChoices(
  providers: readonly { site: Provider; host: RegExp }[],
  /** The store unarmed, as `creds list` reads it. */
  store: CredentialStore,
  /** The session's credential key (`credentialFor(SITE_LOGINS, site)`). */
  site: string,
  url: string,
): Promise<SignInChoices | null> {
  const p = providers.find((x) => x.host.test(url));
  if (!p) return null;
  const rows = (await accountsOn(store, p.site)).filter((r) => r.username !== "(no username)");
  if (!rows.length) return null;
  let own: string | null = site === p.site || site.startsWith(`${p.site}@`) ? site : null;
  if (!own) {
    const cred = await store.get(site).catch(() => null);
    const user = cred?.via === p.site ? cred.username.trim().toLowerCase() : null;
    own = rows.find((r) => r.username.trim().toLowerCase() === user)?.name ?? null;
  }
  const accounts = rows.map((r) => ({
    key: r.name,
    user: r.username,
    ...(r.name === own ? { own: true } : {}),
  }));
  accounts.sort((a, b) => Number(!!b.own) - Number(!!a.own));
  return { provider: p.site, accounts };
}
