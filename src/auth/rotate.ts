/**
 * Change a site's password ourselves, in three steps: the new one is drawn here and saved as
 * `tryingPassword` beside the old one; it is typed into the site's change-password page; then a
 * sign-in in a clean browser proves which of the two works (`password.ts`). A page's words never
 * decide it. Neither value leaves the process.
 */

import type { CredentialStore } from "credvault";
import { newPassword } from "credvault";
import { defineFlow } from "../browser/flow.js";
import { looksLikeWall } from "../browser/session.js";
import { LoginFailed, passwordOf, type SiteLogin } from "./login.js";

/** Steps 1 and 2; the result says what the page answered, for a person. */
export function rotatePasswordFlow(
  login: Pick<SiteLogin, "site" | "credential" | "passwordChange">,
  store: CredentialStore,
  draw: () => string = () => newPassword(),
) {
  const spec = login.passwordChange;
  if (!spec)
    throw new LoginFailed(login.site, "rotate: no change-password page known for the site");
  const credName = login.credential ?? login.site;
  return defineFlow<undefined, string>({
    site: login.site,
    name: "rotate-password",
    async run(fp) {
      const cred = await store.get(credName);
      if (!cred) throw new LoginFailed(login.site, `rotate: no credential stored for ${credName}`);
      if (cred.tryingPassword)
        throw new LoginFailed(
          login.site,
          `rotate: ${credName} has a new password no sign-in has proven yet: autobrowse creds rotate ${login.site}`,
        );
      const current = passwordOf(login.site, cred);
      const next = draw();
      await fp.open(typeof spec.url === "string" ? spec.url : spec.url(cred));
      if (spec.current && (await fp.has(spec.current, 3_000)))
        await fp.act({ kind: "fill", value: current }, spec.current, {
          goal: "type the current password",
        });
      await fp.act({ kind: "fill", value: next }, spec.next, { goal: "type the new password" });
      if (spec.confirm)
        await fp.act({ kind: "fill", value: next }, spec.confirm, {
          goal: "confirm the new password",
        });
      // Saved before the click: whatever the site does with it, both are on disk.
      await store.put(credName, { ...cred, tryingPassword: next });
      await fp.act({ kind: "click" }, spec.submit, {
        goal: "change the password",
        irreversible: true,
      });
      await fp.wait(3_000);
      const text = (await fp.text()).replace(/\s+/g, " ");
      return spec.done.test(text) || spec.done.test(fp.url())
        ? `${credName}: the page says the password changed`
        : `${credName}: the page did not confirm the change: ${text.slice(0, 160)}`;
    },
  });
}

/** Step 3, in a browser with no session: the sign-in itself stores what it proved. */
export function provePasswordFlow(login: Pick<SiteLogin, "site" | "home" | "loggedIn">) {
  return defineFlow<undefined, void>({
    site: login.site,
    name: "prove-password",
    async run(fp) {
      if (!login.home) fp.human(`no home page known for ${login.site}`);
      await fp.open(login.home); // a wall here signs in
      if (await login.loggedIn(fp)) return;
      if (await looksLikeWall(fp.page)) await fp.signIn();
      if (!(await login.loggedIn(fp))) fp.human("not signed in after opening the home page");
    },
  });
}
