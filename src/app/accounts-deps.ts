/** What `autobrowse accounts` works on: the policy, the credential store and the mail of the owner. */
import { readFile } from "node:fs/promises";
import { fileSignInHolds, liftHolds } from "../auth/login.js";
import { expandHome } from "../google/auth.js";
import { legacyForwards } from "../mail/forwards.js";
import type { AccountsCliDeps } from "./cli-accounts.js";
import type { Settings } from "./config.js";
import { envStoreFor } from "./services-keys.js";
import { credentialsFor, identitiesFor } from "./services-state.js";
import { settingsPath } from "./settings-file.js";

const mailbox = async (settings: Settings) =>
  (await import("./services-mail.js")).mailboxFor(settings);

export const accountsDepsFor = (settings: Settings): AccountsCliDeps => ({
  identities: identitiesFor(settings),
  credentials: credentialsFor(settings, { armed: false }),
  env: (n) => process.env[n],
  envNames: () => Object.keys(process.env),
  workspaceDomain: settings.googleWorkspaceDomain?.toLowerCase() ?? null,
  // one read of the inbox, so a dead token shows dead (WA-1572)
  readInbox: async (inbox) => {
    const { gmailFor } = await import("./services-reach.js");
    await gmailFor(settings).search(inbox, "in:anywhere", 1);
  },
  // The list is this command's own: each push is the whole list again.
  push: (text) => envStoreFor(settings).put("AUTOBROWSE_ACCOUNTS", text, { replace: true }),
  // the address's sources raced (src/mail, WA-1588)
  code: async (address, o) => (await mailbox(settings)).code(address, o),
  link: async (address, o) => (await mailbox(settings)).link(address, o),
  mail: async (address, since) => (await mailbox(settings)).mail(address, { since }),
  savePassword: async (site, password) => {
    const store = credentialsFor(settings);
    const cred = await store.get(site);
    if (!cred) throw new Error(`no credential stored for ${site}`);
    await store.put(site, {
      ...cred,
      password,
      ...(cred.password ? { previousPassword: cred.password } : {}),
    });
    liftHolds(fileSignInHolds(expandHome(settings.signInHoldsFile)), site, cred);
  },
  legacy: {
    // raw: the store's parse keeps no field it does not know
    records: () =>
      readFile(expandHome(settings.accountsFile), "utf8").then(
        (t) => JSON.parse(t) as unknown[],
        () => [],
      ),
    forwards: () => legacyForwards(process.env, settingsPath()),
  },
});
