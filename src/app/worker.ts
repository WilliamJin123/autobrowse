/**
 * The worker: the one process on this Mac that runs autobrowse's queued work (runs, site calls,
 * jobs) and its upkeep. durable's host keeps it up (durable `deploy/mac/host.json`, `workers`).
 * - `runtime: door`: durable's Postgres store, namespace `autobrowse`. A dispatcher claims this
 *   namespace's rows; durable's schedules make the upkeep runs, so `durable jobs pause autobrowse`
 *   holds all of it (designs/2026-12-21-runs-on-durable-door.md). It claims only while durable's
 *   tables are at the version its library knows (tables-match.ts).
 * - `runtime: sqlite`: the runner's file, and the upkeep on timers (designs/2026-11-16-local-runner.md).
 * `do` has no doer here (503).
 * `--self-update`: a new commit restarts it (self-update.ts). `--check`: load everything, then exit.
 */
import { monitorEventLoopDelay } from "node:perf_hooks";
import pino from "pino";
import { beforeClose, exitAfterBrowsers } from "../browser/close-on-signal.js";
import { logPressureOnTimer } from "../browser/memory-pressure-log.js";
import { httpClient } from "../clients/http.js";
import { expandHome } from "../google/auth.js";
import { startRunner } from "../runtime/index.js";
import { COMPILED_DIR } from "../workflows/roots.js";
import { proveCompiled } from "./backend.js";
import { databaseUrlOf } from "./client.js";
import { holdBulk } from "./metered.js";
import { opsLane } from "./ops.js";
import { boot } from "./owner.js";
import { runIn, selfUpdate } from "./self-update.js";
import { buildApp, diskUpkeep, probesDirFor, probeUpkeep, upstreamUpkeep } from "./services.js";
import { claimWhileTablesMatch } from "./tables-match.js";
import { upkeepSchedules, upkeepService } from "./upkeep.js";

const NAMESPACE = "autobrowse";

const { root, settings } = boot();
const log = pino({ level: settings.logLevel });
const app = await buildApp(settings, log);
if (process.argv.includes("--check")) {
  await import("../runtime/pg.js");
  process.exit(0);
}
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
const ops = opsLane(httpClient());
const alert = async (text: string) => {
  await ops?.(text, { ping: true }).catch((e) => warn("ops lane", e));
};

let runtime: Record<string, unknown>;
if (settings.runtime === "door") {
  const pg = await import("../runtime/pg.js");
  const sql = pg.postgres(databaseUrlOf(settings), {
    max: 4,
    onnotice: () => {},
    connection: { application_name: "autobrowse-worker" },
  });
  const registry = new pg.Registry([...app.services, upkeepService(passes, settings.owner)]);
  const names = [...registry.services.keys()];
  const claims = () =>
    new pg.Dispatcher({
      sql,
      concurrency: 4,
      // a person's pause on the namespace, or one service, holds its rows at claim
      lane: { only: names, pauses: { except: [] } },
      run: (c) => pg.runTurn({ sql, registry, log: warn }, c),
      log: warn,
    });
  let dispatcher: ReturnType<typeof claims> | undefined;
  const look = claimWhileTablesMatch({
    gap: () => pg.tablesGap(sql),
    start: async () => {
      await pg.register(sql, registry, { namespace: NAMESPACE });
      for (const s of upkeepSchedules(settings.owner)) await pg.putSchedule(sql, s);
      dispatcher = claims();
      await dispatcher.start();
    },
    stop: async () => {
      await dispatcher?.stop();
      dispatcher = undefined;
    },
    alert,
    say: (msg, extra) => log.info(extra ?? {}, msg),
  });
  await look();
  setInterval(() => void look().catch((e) => warn("tables check", e)), 60_000).unref();
  // the runs end first, then the browsers they drive close, then the process leaves
  beforeClose(async () => {
    await dispatcher?.stop();
    await sql.end({ timeout: 5 });
  });
  const stop = () => void exitAfterBrowsers(0);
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
  if (maxMs > 2_000) log.warn({ maxMs }, "worker event loop stalled");
  loopDelay.reset();
}, 10_000).unref();
if (process.argv.includes("--self-update")) {
  const run = runIn(root);
  const look = selfUpdate({
    run,
    loads: () => run(process.execPath, ["--import", "tsx", "src/app/worker.ts", "--check"]),
    held: () => holdBulk(),
    // SIGTERM is the clean way out: the dispatcher stops, parked browsers close
    exit: () => {
      process.kill(process.pid, "SIGTERM");
      setTimeout(() => process.exit(0), 60_000).unref();
    },
    say: (msg, extra) => log.info(extra ?? {}, msg),
    alert,
  });
  await look();
  setInterval(() => void look(), 60_000).unref();
}
log.info({ ...runtime, browser: settings.browser }, "worker up");
