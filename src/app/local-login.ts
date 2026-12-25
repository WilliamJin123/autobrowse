/**
 * The stored-login hook for a library caller's flow runner (careers' compiled flows: `fp.signIn(site)`).
 * This install's settings and logins, booted once; heavy modules load on first call.
 */
import type { AccountHook, MailReader } from "../auth/account.js";
import type { LoginProvider } from "../auth/login.js";

let got: Promise<LoginProvider> | null = null;
export function localLogin(): Promise<LoginProvider> {
  got ??= (async () => {
    const [{ boot }, { loadDataLogins }, { loginFor }, { gmailFor }] = await Promise.all([
      import("./owner.js"),
      import("./services-logins.js"),
      import("./services-signin.js"),
      import("./services-reach.js"),
    ]);
    const { settings } = boot();
    loadDataLogins(settings);
    return loginFor(settings, gmailFor(settings));
  })();
  return got;
}

/**
 * The account hook (`fp.account`, careers designs/2026-12-10-compile-unblock.md D1) on this install's
 * credential store, codes and sign-in holds. `mail`: the caller's inbox for reset and verify links
 * (careers reads its own Gmail); autobrowse never imports the caller.
 */
export async function localAccount(o: { mail?: MailReader } = {}): Promise<AccountHook> {
  const [
    { boot },
    state,
    { codesFor },
    { gmailFor },
    { accountProvider },
    { fileSignInHolds },
    { expandHome },
  ] = await Promise.all([
    import("./owner.js"),
    import("./services-state.js"),
    import("./services-signin.js"),
    import("./services-reach.js"),
    import("../auth/account.js"),
    import("../auth/sign-in-holds.js"),
    import("../google/auth.js"),
  ]);
  const { settings } = boot();
  return accountProvider({
    store: state.credentialsFor(settings, { by: "account" }),
    codes: codesFor(settings, gmailFor(settings)),
    holds: fileSignInHolds(expandHome(settings.signInHoldsFile)),
    audit: state.auditFor(settings),
    ...(o.mail ? { mail: o.mail } : {}),
  });
}
