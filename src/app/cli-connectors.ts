/**
 * `autobrowse connectors …`: the connector apps (HubSpot, QuickBooks,
 * Jobber). `keys` reads an app's client id and secret off its console into
 * the store; `hubspot-upload` redeploys the HubSpot project from
 * `assets/connectors/hubspot`. Nothing prints a value.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import type { EnvStore } from "credvault";
import type { BrowserFlow, FlowRunner } from "../browser/flow.js";
import {
  CONNECTOR_KEYS,
  type ConnectorApp,
  hubspotConnectorKeys,
  jobberConnectorKeys,
  quickbooksConnectorKeys,
} from "../browser/flows/connector-keys.js";
import { CONNECTOR_URLS, connectorProfile } from "../sites/connectors.js";

const CONNECTOR_FLOWS: Record<ConnectorApp, BrowserFlow<never, unknown>> = {
  hubspot: hubspotConnectorKeys as BrowserFlow<never, unknown>,
  quickbooks: quickbooksConnectorKeys as BrowserFlow<never, unknown>,
  "quickbooks-dev": quickbooksConnectorKeys as BrowserFlow<never, unknown>,
  jobber: jobberConnectorKeys as BrowserFlow<never, unknown>,
};

import { runLeg } from "../engine/leg.js";
import type { SiteFacade } from "../sites/facade.js";

const HUBSPOT_ACCOUNT = "343773398";

const appOf = (s: string): ConnectorApp => {
  if (!(s in CONNECTOR_KEYS))
    throw new Error(`no connector app ${s}; one of ${Object.keys(CONNECTOR_KEYS).join(", ")}`);
  return s as ConnectorApp;
};

export function registerConnectorsCommands(
  program: Command,
  deps: {
    store: () => EnvStore;
    sites: () => Promise<SiteFacade | undefined>;
    runner: () => Promise<FlowRunner>;
  },
): void {
  const c = program
    .command("connectors")
    .description(
      "wren's connector apps (HubSpot, QuickBooks, Jobber): keys, prod env, HubSpot deploy",
    );
  c.command("keys <app>")
    .description(
      `Read one app's client id and secret off its developer console into the store (${Object.keys(CONNECTOR_KEYS).join(", ")})`,
    )
    .option("--check", "compare with the store instead: say which match, keep nothing")
    .action(async (name: string, o: { check?: boolean }) => {
      const app = appOf(name);
      if (o.check) {
        const runner = await deps.runner();
        const flow = CONNECTOR_FLOWS[app];
        const seen = new Map<string, string>();
        await runLeg(
          runner,
          { ...flow, site: connectorProfile(app) },
          {
            url: CONNECTOR_URLS[app],
            ...(app === "quickbooks-dev" ? { dev: true } : {}),
            sink: { put: async (n: string, v: string) => void seen.set(n, v) },
          },
        );
        const stored = await deps.store().getMany([...CONNECTOR_KEYS[app]]);
        for (const n of CONNECTOR_KEYS[app])
          console.log(`${n}: ${stored[n] === seen.get(n) ? "matches" : "DIFFERS"}`);
        return;
      }
      const sites = await deps.sites();
      if (!sites) throw new Error("no site apis here");
      const { made } = await sites.setup("connectors", `${app}-keys`, null, connectorProfile(app));
      // The site sink keeps them in the shared store too.
      console.log(`kept ${made.join(", ")}`);
    });
  c.command("hubspot-upload")
    .description(
      "Build and deploy the HubSpot project app (assets/connectors/hubspot) with the HubSpot CLI, as HUBSPOT_PERSONAL_ACCESS_KEY",
    )
    .action(async () => {
      const key = await deps.store().get("HUBSPOT_PERSONAL_ACCESS_KEY");
      if (!key) throw new Error("no HUBSPOT_PERSONAL_ACCESS_KEY in the store");
      const cwd = fileURLToPath(new URL("../../assets/connectors/hubspot", import.meta.url));
      const r = spawnSync(
        "npx",
        ["-y", "@hubspot/cli@8", "project", "upload", "--use-env", "--force-create"],
        {
          cwd,
          stdio: "inherit",
          env: {
            ...process.env,
            HUBSPOT_PERSONAL_ACCESS_KEY: key,
            HUBSPOT_ACCOUNT_ID: HUBSPOT_ACCOUNT,
          },
        },
      );
      if (r.status !== 0) process.exitCode = r.status ?? 1;
    });
}
