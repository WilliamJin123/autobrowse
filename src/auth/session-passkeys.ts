/**
 * The passkeys a session's virtual authenticator holds: every stored one.
 * A "Sign in with Google" popup lands on accounts.google.com inside this
 * session; an authenticator without the Google key fails Google's passkey
 * step at once (`pk/error`). No filter needed: each key answers only its own
 * rpId, and Google names the account in `allowCredentials`.
 */
import type { CredentialStore } from "credvault";
import type { PasskeyRecord } from "../browser/webauthn.js";

export async function sessionPasskeys(
  /** The armed, shared store: the session's own key, fresh from SSM. */
  store: CredentialStore,
  /** The session's own credential key (`credentialFor(SITE_LOGINS, site)`). */
  own: string,
  /** This Mac's file copy, canary wire off: a read here never alerts or calls SSM. */
  local: CredentialStore,
): Promise<PasskeyRecord[]> {
  const byId = new Map<string, PasskeyRecord>();
  // `owner`: which account a sign-in used (`sign-in-via.ts`)
  const add = (owner: string, cred: { passkeys?: PasskeyRecord[] } | null) => {
    for (const p of cred?.passkeys ?? [])
      if (!byId.has(p.credentialId)) byId.set(p.credentialId, { ...p, owner });
  };
  // one unreadable entry never costs the session its other keys
  add(own, await store.get(own).catch(() => null));
  for (const key of await local.list().catch(() => [] as string[]))
    if (key !== own) add(key, await local.get(key).catch(() => null));
  return [...byId.values()];
}
