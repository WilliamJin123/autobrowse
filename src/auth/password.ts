/**
 * A login's password change (credvault designs/2026-12-27-one-login-file-in-s3.md). The site
 * cannot join our save, so a new password is kept as `tryingPassword` beside the old one until a
 * sign-in proves which of the two works; only that sign-in moves it.
 */
import type { Credential } from "credvault";

/** The login with a password known to be the site's now: the old one steps back, nothing is on trial. */
export function withPassword<T extends Partial<Credential>>(cred: T, password: string) {
  const { tryingPassword: _t, ...rest } = cred;
  return {
    ...rest,
    password,
    ...(cred.password && cred.password !== password ? { previousPassword: cred.password } : {}),
  };
}

/**
 * The login after a sign-in that typed `worked`: null when that says nothing (no change on trial,
 * or some other value typed).
 */
export function settledBy(cred: Credential, worked: string | null): Credential | null {
  if (!cred.tryingPassword || !worked) return null;
  if (worked === cred.tryingPassword) return withPassword(cred, worked) as Credential;
  if (worked !== cred.password) return null;
  const { tryingPassword: _t, ...rest } = cred;
  return rest as Credential;
}

/** The ways a password on trial signs in: the new one alone, then the old one alone. */
export function passwordTries(own: Credential): Credential[] {
  if (!own.tryingPassword || !own.password) return [own];
  const { tryingPassword, previousPassword: _p, ...rest } = own;
  return [
    { ...rest, password: tryingPassword },
    { ...rest, password: own.password },
  ] as Credential[];
}
