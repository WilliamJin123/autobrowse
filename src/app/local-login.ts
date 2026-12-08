/**
 * The stored-login hook for a library caller's flow runner (careers' compiled flows: `fp.signIn(site)`).
 * This install's settings and logins, booted once; heavy modules load on first call.
 */
import type { LoginProvider } from "../auth/login.js";

let got: Promise<LoginProvider> | null = null;
export function localLogin(): Promise<LoginProvider> {
  got ??= (async () => {
    const [{ boot }, { loadDataLogins }, { loginFor }, { gmailFor }] = await Promise.all([
      import("./owner.js"),
      import("./services-state.js"),
      import("./services-signin.js"),
      import("./services-reach.js"),
    ]);
    const { settings } = boot();
    loadDataLogins(settings);
    return loginFor(settings, gmailFor(settings));
  })();
  return got;
}
