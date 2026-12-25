/**
 * What the worker's services are called and how their objects are keyed: all a client needs to
 * call one, without loading the code behind it.
 */
import { named, operator } from "../owner.js";

export const BROWSER_SERVICE = "browser";

export const SITES_SERVICE = "sites";

/** Hand-written workflows, wired with their own deps in services.ts. */
export const HAND_WRITTEN = new Set([
  "domain",
  "redirect",
  "sender-domain",
  "inbox-activity",
  "workspace-inbox",
  "bootstrap",
  "inbox-fleet",
]);

export const COMPILED_OBJECT = { name: "Compiled" } as const;

export const compiledKey = (workflow: string, key: string): string => `${workflow}/${key}`;

export const REGISTRY = { name: "Runs" } as const;

export const REGISTRY_KEY = "all";

export const registryOf = (owner: string = operator()) => ({
  name: named(REGISTRY.name, owner),
});
