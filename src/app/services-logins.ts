/** Sign-ins kept as data, and the access tokens minted from them. */
import { join } from "node:path";
import { addSiteLogins } from "../auth/sites.js";
import { registerDataLogins } from "../mods/login.js";
import { fileMintedTokens } from "../sites/oauth.js";
import { repoWalkLogins, walkLogins } from "../walks/login.js";
import type { Settings } from "./config.js";
import { loginsDirFor, modsDirFor, stateDirFor, walksDirFor } from "./services-state.js";

/** Minted access tokens the worker and every CLI run on this machine share. */
export const mintedTokensFor = (settings: Settings) =>
  fileMintedTokens(join(stateDirFor(settings), "access-tokens.json"));

/** Add the repo's sign-in walks, then the owner's data logins, installed mods' and sign-in walks, to `SITE_LOGINS`; every entry point, after `boot()`. */
export const loadDataLogins = (settings: Settings): void => {
  // first: a repo sign-in walk beats the state dir's data login or cut walk for its site
  addSiteLogins(repoWalkLogins(undefined, walksDirFor(settings)), { builtIn: true });
  registerDataLogins(loginsDirFor(settings), modsDirFor(settings));
  addSiteLogins(walkLogins(walksDirFor(settings)));
};
