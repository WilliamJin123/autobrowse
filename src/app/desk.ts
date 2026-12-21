/**
 * The desk: the one process on this Mac that runs autobrowse's queued work (runs, site calls,
 * jobs) and its upkeep. launchd keeps it up: `deploy/desk/`.
 * - `runtime: door`: durable's Postgres store, namespace `autobrowse`. A dispatcher claims this
 *   namespace's rows; durable's schedules make the upkeep runs, so `durable jobs pause autobrowse`
 *   holds all of it (designs/2026-12-21-runs-on-durable-door.md).
 * - `runtime: sqlite`: the runner's file, and the upkeep on timers (designs/2026-11-16-local-runner.md).
 * `do` has no doer here (503).
 */
import { monitorEventLoopDelay } from "node:perf_hooks";
import pino from "pino";
import { logPressureOnTimer } from "../browser/memory-pressure-log.js";
import { expandHome } from "../google/auth.js";
import { startRunner } from "../runtime/index.js";
import { COMPILED_DIR } from "../workflows/roots.js";
import { proveCompiled } from "./backend.js";
import { databaseUrlOf } from "./client.js";
import { boot } from "./owner.js";
import { buildApp, diskUpkeep, probesDirFor, probeUpkeep, upstreamUpkeep } from "./services.js";
import { upkeepSchedules, upkeepService } from "./upkeep.js";

const NAMESPACE = "autobrowse";

const { settings } = boot();
const log = pino({ level: settings.logLevel });
const app = await buildApp(settings, log);
const passes = {
  disk: diskUpkeep(settings, log).pass,
  probe: probeUpkeep(log, {
    dir: probesDirFor(settings),
    root: COMPILED_DIR,
    sites: app.sites,
    prove: (name, plan) => proveCompiled(app.catalog, app.browser, name, plan),
  }),
  upstream: () => upstreamUpkeep(log),
};
const warn = (msg: string, err?: unknown) =>
  log.warn({ err: err === undefined ? undefined : String(err) }, msg);

let runtime: Record<string, unknown>;
if (settings.runtime === "door") {
  const pg = await import("../runtime/pg.js");
  const sql = pg.postgres(databaseUrlOf(settings), {
    max: 4,
    onnotice: () => {},
    connection: { application_name: "autobrowse-desk" },
  });
  const registry = new pg.Registry([...app.services, upkeepService(passes, settings.owner)]);
  await pg.register(sql, registry, { namespace: NAMESPACE });
  for (const s of upkeepSchedules(settings.owner)) await pg.putSchedule(sql, s);
  const names = [...registry.services.keys()];
  const dispatcher = new pg.Dispatcher({
    sql,
    concurrency: 4,
    // a person's pause on the namespace, or one service, holds its rows at claim
    lane: { only: names, pauses: { except: [] } },
    run: (c) => pg.runTurn({ sql, registry, log: warn }, c),
    log: warn,
  });
  await dispatcher.start();
  const stop = async () => {
    await dispatcher.stop();
    await sql.end({ timeout: 5 });
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  runtime = { runtime: "door", namespace: NAMESPACE, services: names.length };
} else {
  // runs survive a restart; a worker (`autobrowse worker`) may hold the file instead
  const runner = await startRunner({
    file: expandHome(settings.runnerFile),
    services: app.services,
    log: warn,
  });
  const every = (ms: number, firstMs: number, pass: () => Promise<void>) => {
    setInterval(() => void pass(), ms).unref();
    setTimeout(() => void pass(), firstMs).unref();
  };
  every(Math.max(settings.shotsEveryMinutes, 15) * 60_000, 60_000, passes.disk);
  every(6 * 3_600_000, 30 * 60_000, passes.probe);
  every(6 * 3_600_000, 3_600_000, passes.upstream);
  runtime = { runtime: "sqlite", runner: runner.dispatching ? "dispatching" : "calls only" };
}
// what holds memory, each minute under pressure (11-09 incident)
logPressureOnTimer((e) => log.warn({ err: String(e) }, "memory pressure log"));
// A stalled event loop starves every turn on it: leases lapse and runs are claimed again.
// Log any stall over 2 s, so the next one is proven.
const loopDelay = monitorEventLoopDelay({ resolution: 50 });
loopDelay.enable();
setInterval(() => {
  const maxMs = Math.round(loopDelay.max / 1e6);
  if (maxMs > 2_000) log.warn({ maxMs }, "desk event loop stalled");
  loopDelay.reset();
}, 10_000).unref();
// deploy/desk/update.mjs waits for this exact message after a restart.
log.info({ ...runtime, browser: settings.browser }, "desk up");
