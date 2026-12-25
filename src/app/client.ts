/**
 * Clients for the CLI and the UI server: one place that knows the object names and where each runs.
 * `runtime: sqlite`: the local runner's file (designs/2026-11-16-local-runner.md). `runtime: door`:
 * durable's door on this Mac, namespace `autobrowse` (designs/2026-12-21-runs-on-durable-door.md).
 */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import * as clients from "@restatedev/restate-sdk-clients";
import type { BrowserService } from "../engine/browser-service.js";
import type { RunObject } from "../engine/object.js";
import type { RunsRegistry } from "../engine/registry.js";
import {
  BROWSER_SERVICE,
  COMPILED_OBJECT,
  compiledKey,
  HAND_WRITTEN,
  REGISTRY_KEY,
  registryOf,
  SITES_SERVICE,
} from "../engine/service-names.js";
import type { AnyWorkflow } from "../engine/workflow.js";
import { expandHome } from "../google/auth.js";
import { named, operator } from "../owner.js";
import {
  doorFetch,
  ingressOf,
  RUNNER_URL,
  type RuntimeStore,
  sqliteStore,
} from "../runtime/index.js";
import type { SitesService } from "../sites/service.js";
import type { Settings } from "./config.js";

/** One try at a call that answers at once (a send, a peek); a stalled door holds it no longer. */
export const DOOR_TRY_MS = 10_000;
/** A keyed send tries again till this long has passed: the door takes it when it wakes. */
export const DOOR_SEND_MS = 120_000;

const timedOut = (e: unknown) =>
  e instanceof Error &&
  (e.name === "TimeoutError" || e.name === "AbortError" || /aborted|timeout/i.test(e.message));

/** The local runner's 404 for a service no worker has registered in the file yet. */
const UNKNOWN = { unknownHint: "start `autobrowse worker` once" };

type DoorSettings = Pick<Settings, "runtime" | "durableDoorUrl" | "durableTokenFile">;

/** One key: the process env first, else durable's env file. */
function durableKey(s: DoorSettings, key: "DURABLE_DOOR_TOKEN" | "DURABLE_DATABASE_URL"): string {
  const own = process.env[key];
  if (own) return own;
  const file = expandHome(s.durableTokenFile);
  let v: string | undefined;
  try {
    v = parseEnv(readFileSync(file, "utf8"))[key];
  } catch (e) {
    throw new Error(`runtime door: cannot read ${file}: ${(e as Error).message}`);
  }
  if (!v) throw new Error(`runtime door: ${file} lacks ${key}`);
  return v;
}

export interface Door {
  url: string;
  /** Read at the first call: a command that never queues never needs the file. */
  token: () => string;
}

/** durable's door in `runtime: door`; null in `sqlite`. */
export function doorOf(s: DoorSettings): Door | null {
  if (s.runtime !== "door") return null;
  let token: string | undefined;
  return {
    url: s.durableDoorUrl.replace(/\/$/, ""),
    token: () => {
      token ??= durableKey(s, "DURABLE_DOOR_TOKEN");
      return token;
    },
  };
}

/** The worker's own login to durable's database (`runtime: door`). */
export const databaseUrlOf = (s: DoorSettings): string => durableKey(s, "DURABLE_DATABASE_URL");

export interface IngressOptions {
  /** One try's limit and the send's whole limit, ms; `DOOR_TRY_MS`, `DOOR_SEND_MS` when absent. */
  tryMs?: number;
  sendMs?: number;
  /** durable's door: every call goes there. Null: the runner's file. */
  door: Door | null;
  /** Whose worker to call: every object and service name carries it. */
  owner?: string;
  /** The runner's file (opened on first use), or the store this process already runs. */
  runner: string | RuntimeStore;
}

export function ingress(opts: IngressOptions) {
  const { door } = opts;
  let local: { conn: clients.Ingress; fetch: typeof fetch } | undefined;
  const via = () => {
    if (!local) {
      if (door) {
        const auth = { authorization: `Bearer ${door.token()}` };
        const http: typeof fetch = (input, init) =>
          fetch(input, { ...init, headers: { ...auth, ...(init?.headers ?? {}) } });
        local = { conn: clients.connect({ url: door.url, headers: auth }), fetch: http };
      } else {
        const store =
          typeof opts.runner === "string" ? sqliteStore(expandHome(opts.runner)) : opts.runner;
        local = { conn: ingressOf(store, UNKNOWN), fetch: doorFetch(store, UNKNOWN) };
      }
    }
    return local;
  };
  const base = door?.url ?? RUNNER_URL;
  const tryMs = opts.tryMs ?? DOOR_TRY_MS;
  const sendMs = opts.sendMs ?? DOOR_SEND_MS;
  const owner = opts.owner ?? operator();
  const compiled = { name: named(COMPILED_OBJECT.name, owner) };
  return {
    /** Where calls go, for a person: the door's URL, or the runner's file. */
    where: door ? door.url : typeof opts.runner === "string" ? opts.runner : "the runner's file",
    /** A run of `workflow`: hand-written ones have an object each; compiled ones share `Compiled`. */
    run: (workflow: string, key: string) =>
      HAND_WRITTEN.has(workflow)
        ? via().conn.objectClient<RunObject<AnyWorkflow>>({ name: named(workflow, owner) }, key)
        : via().conn.objectClient<RunObject<AnyWorkflow>>(compiled, compiledKey(workflow, key)),
    registry: () =>
      via().conn.objectClient<RunsRegistry>(registryOf(owner) as RunsRegistry, REGISTRY_KEY),
    /** The browser legs (`browser/flow`). */
    browser: () =>
      via().conn.serviceClient<BrowserService>({
        name: named(BROWSER_SERVICE, owner),
      } as BrowserService),
    /** The site facade (`sites/*`). */
    sites: () =>
      via().conn.serviceClient<SitesService>({
        name: named(SITES_SERVICE, owner),
      } as SitesService),
    /** Jobs (`app/jobs.ts`): a send by key, then attach, or a look at the output that never waits. */
    job: {
      send: async (
        service: string,
        handler: string,
        input: unknown,
        o: { key: string; delayMs?: number },
      ): Promise<clients.Send> => {
        const name = named(service, owner);
        const client = via().conn.serviceSendClient({ name }) as unknown as Record<
          string,
          (i: unknown, opts: unknown) => Promise<clients.Send>
        >;
        const send = client[handler];
        if (!send) throw new Error(`job: no handler ${handler}`);
        // Keyed: a try the door saw before it stalled and the next one are one job.
        const until = Date.now() + sendMs;
        for (;;) {
          try {
            return await send(
              input,
              clients.rpc.sendOpts({
                idempotencyKey: o.key,
                timeout: tryMs,
                ...(o.delayMs ? { delay: o.delayMs } : {}),
              }),
            );
          } catch (e) {
            if (!timedOut(e) || Date.now() + tryMs > until)
              throw timedOut(e)
                ? new Error(
                    `job: the door at ${base} did not take ${service}/${handler} in ${sendMs / 1000} s. It may take it when it wakes; the same command again is the same job (key ${o.key})`,
                  )
                : e;
          }
        }
      },
      result: async (id: string): Promise<unknown> =>
        via().conn.result({ invocationId: id, status: "Accepted", attachable: true }),
      /** 470 while the invocation runs: `{done: false}`. */
      output: async (
        id: string,
      ): Promise<{ done: false } | { done: true; status: number; body: string }> => {
        const r = await via()
          .fetch(`${base}/restate/invocation/${encodeURIComponent(id)}/output`, {
            signal: AbortSignal.timeout(tryMs),
          })
          .catch((e: unknown) => {
            throw timedOut(e)
              ? new Error(`job: the door at ${base} did not answer in ${tryMs / 1000} s`)
              : e;
          });
        if (r.status === 470) return { done: false };
        return { done: true, status: r.status, body: await r.text() };
      },
    },
  };
}

export type Ingress = ReturnType<typeof ingress>;

/** The client a CLI command calls runs through. */
export const clientFor = (settings: Settings): Ingress =>
  ingress({ door: doorOf(settings), owner: settings.owner, runner: settings.runnerFile });

/**
 * A call with no dispatcher behind it waits, silently, until this Mac's worker or a
 * worker is up: say so after a while instead of looking hung. The call itself
 * is left to finish (the runner's file holds it).
 */
export const patientFor =
  (settings: Settings) =>
  async <T>(call: PromiseLike<T>, afterMs = 10_000): Promise<T> => {
    const note = setTimeout(
      () =>
        console.error(
          settings.runtime === "door"
            ? `still waiting after ${afterMs / 1000} s: durable's door holds the call, but no worker runs it, or namespace autobrowse is paused (durable jobs list)`
            : `still waiting after ${afterMs / 1000} s: ${settings.runnerFile} holds the call, but nothing runs it (the Mac's worker is down; or start one: autobrowse worker)`,
        ),
      afterMs,
    );
    try {
      return await call;
    } finally {
      clearTimeout(note);
    }
  };
