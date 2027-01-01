/** What the bootstrap workflow calls, built from settings. */
import type { EnvStore } from "credvault";
import { rotateKey } from "../auth/keys.js";
import type { FlowRunner } from "../browser/flow.js";
import { verifyCloudflareToken } from "../clients/cloudflare.js";
import { type HttpClient, httpClient } from "../clients/http.js";
import type { BootstrapDeps } from "../workflows/bootstrap/index.js";
import type { Settings } from "./config.js";
import { keyKeeperFor } from "./services-keys.js";

/**
 * Where minted secrets go, and are listed from with their expiry: the env
 * store (SSM) in prod; elsewhere the env file in front of it, so a token
 * minted on the laptop is on the box and survives the laptop.
 */
/** The bootstrap workflow's deps; the worker and `autobrowse cloudflare token` share them. */
export function bootstrapDepsFor(
  settings: Settings,
  browser: FlowRunner,
  sink: EnvStore,
  http: HttpClient = httpClient(),
): BootstrapDeps {
  return {
    browser,
    sink,
    current: () => ({
      cloudflareAccountId:
        process.env.CLOUDFLARE_ACCOUNT_ID ?? settings.cloudflareAccountId ?? null,
    }),
    stored: async (key) =>
      process.env[key] ??
      (key === "CLOUDFLARE_API_TOKEN" ? settings.cloudflareApiToken : undefined) ??
      (await sink.get(key).catch(() => null)) ??
      null,
    verifyCloudflareToken: (token) => verifyCloudflareToken(http, token),
    filledBy: async (name) => (await keyKeeperFor(settings).filledBy?.(name)) ?? null,
    rotate: async (address, token) => {
      const keeper = keyKeeperFor(settings);
      const { key } = await rotateKey(keeper, address, token, {
        owner: settings.owner,
        now: Date.now(),
      });
      // The old id is in `previous`: the projection replaces the name as a rotation.
      await keeper.project([key.site]);
    },
  };
}
