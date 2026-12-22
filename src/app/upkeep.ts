/**
 * The worker's upkeep as a service, for `runtime: door`: durable's schedules make its runs, so a
 * person's pause holds them (designs/2026-12-21-runs-on-durable-door.md, step 5). In `sqlite`,
 * the same passes run on timers (`services-state.ts`).
 */
import * as restate from "@restatedev/restate-sdk";
import { named } from "../owner.js";

export const UPKEEP_SERVICE = "Upkeep";

export interface UpkeepPasses {
  disk(): Promise<void>;
  probe(): Promise<void>;
  upstream(): Promise<void>;
}

/** Each pass logs its own failure and returns: a schedule tick never retries. */
export const upkeepService = (passes: UpkeepPasses, owner?: string) =>
  restate.service({
    name: named(UPKEEP_SERVICE, owner),
    handlers: {
      disk: async () => passes.disk(),
      probe: async () => passes.probe(),
      upstream: async () => passes.upstream(),
    },
  });

/** The timers' old cadence; probe and upstream run only when due (weekly). */
export const upkeepSchedules = (owner?: string) =>
  (
    [
      ["disk", "*/15 * * * *", "traces, shots and profiles kept in bounds; Chrome for Testing"],
      ["probe", "15 */6 * * *", "weekly: each site's who-am-I and a re-proof of planned flows"],
      ["upstream", "45 */6 * * *", "weekly: ported OpenCLI routes whose file changed"],
    ] as const
  ).map(([handler, cron, why]) => ({
    name: named(`autobrowse-${handler}`, owner),
    cron,
    tz: "America/Toronto",
    service: named(UPKEEP_SERVICE, owner),
    handler,
    input: {},
    why,
  }));
