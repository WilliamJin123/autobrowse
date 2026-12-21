/** The owner's state folder: identities and credentials, the ledgers and dirs beside them, shots and traces, the timers that keep them. */
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { SSMClient } from "@aws-sdk/client-ssm";
import {
  aesGcmCipher,
  type CanaryOptions,
  type CredentialHistory,
  type CredentialStore,
  canaryStore,
  envCredentials,
  fileAudit,
  fileCredentials,
  keychainKey,
  layeredCredentials,
  plainCipher,
  type SecretAudit,
  ssmCredentialHistory,
  syncedCredentials,
  versionsFile,
} from "credvault";
import type { Logger } from "pino";
import { fileStepLedger, type StepLedger } from "../agent/ledger.js";
import {
  envIdentities,
  fileIdentities,
  type IdentityStore,
  layeredIdentities,
} from "../auth/identities.js";
import { CRED_ENV, keychainOf } from "../auth/keep.js";
import { type NamedStore, namedStore } from "../auth/roles.js";
import { addSiteLogins } from "../auth/sites.js";
import { s3TrackStore } from "../autotrack/store.js";
import { type Fixes, fileFixes } from "../browser/fixes.js";
import { trimProfiles, trimWording } from "../browser/profile-trim.js";
import { fileScreens, type LearnedScreens } from "../browser/screens.js";
import { httpClient } from "../clients/http.js";
import { statsDir } from "../deps/stats.js";
import { expandHome } from "../google/auth.js";
import { registerDataLogins } from "../mods/login.js";
import { modFixes, modScreens, withModFixes, withModScreens } from "../mods/mod.js";
import { isDefaultOwner, ownerKeys } from "../owner.js";
import { closedHour } from "../runs/call-bodies.js";
import { bodiesDirOf } from "../runs/calls.js";
import { clearRun, keepRun, packStale } from "../runs/capture.js";
import { shipLedgers } from "../runs/ledger-ship.js";
import type { ProbeRow } from "../runs/probes.js";
import { s3BlobStore, s3TraceStore } from "../shots/s3.js";
import {
  clearDump,
  keepArtifact,
  keepRecording,
  type ShipReport,
  shipShots,
} from "../shots/ship.js";
import { scrubKeptTraces } from "../shots/trace-scrub.js";
import { keptTraceSteps } from "../shots/trace-steps.js";
import { backupTraces, dirTraceStore, sweepTraces, traceDirName } from "../shots/traces.js";
import type { SiteFacade } from "../sites/facade.js";
import { fileSendJournal, type SendJournal } from "../sites/index.js";
import { fileMintedTokens } from "../sites/oauth.js";
import { repoWalkLogins, walkLogins } from "../walks/login.js";
import type { Proof } from "../workflows/proof.js";
import type { Settings } from "./config.js";
import { holding } from "./metered.js";
import { type OpsLane, opsLane } from "./ops.js";
import { awsFor } from "./owner.js";
import { envStoreFor, ssmFor } from "./services-keys.js";

/** Env credentials first (a Secret in k8s), then the sealed 0600 file; writes go to the file. */
/**
 * The credential store, armed: a read of a canary credential is refused,
 * written to the ledger and, with `notify`, told to a person. `armed:
 * false` is for the operator's own listing; nothing that signs in gets it.
 */
/** The person's accounts and what each is for: the file, else `AUTOBROWSE_ACCOUNTS` (the box). */
export function identitiesFor(settings: Settings): IdentityStore {
  return layeredIdentities(fileIdentities(settings.accountsFile), envIdentities(settings.accounts));
}

const syncedStores = new Map<string, CredentialStore>();

export function credentialsFor(
  settings: Settings,
  o: {
    armed?: boolean;
    notify?: CanaryOptions["notify"];
    by?: string;
    /** Off for a pull or a push: the file alone, not the shared store. */
    shared?: boolean;
  } = {},
): NamedStore {
  const cipher =
    settings.credentialsCipher === "keychain"
      ? aesGcmCipher(keychainKey(keychainOf(settings.owner)))
      : plainCipher;
  const file = fileCredentials(settings.credentialsFile, cipher);
  const env = envCredentials(process.env, CRED_ENV);
  // SSM is the truth: reads ask it first and refresh the file, writes land in both.
  // Env baked in at deploy is only the fallback, so a changed password is never stale on the box.
  // One synced store per file for the whole process: its cache is what keeps KMS reads down.
  const key = `${settings.owner}|${settings.credentialsFile}|${settings.credentialsCipher}|${settings.awsRegion}`;
  const syncedNow = () => {
    const made = syncedStores.get(key);
    if (made) return made;
    const synced = syncedCredentials(file, envStoreFor(settings), {
      ...CRED_ENV,
      history: credentialHistoryFor(settings),
      // Which SSM version the file holds per site, so the next CLI run trusts the file.
      versions: versionsFile(`${expandHome(settings.credentialsFile)}.versions.json`),
      onSharedError: (site, err, during) => {
        if (during === "write")
          console.error(
            `${site}: kept here, not in the shared store (${err instanceof Error ? err.message : String(err)}); autobrowse creds push ${site}`,
          );
      },
    });
    syncedStores.set(key, synced);
    return synced;
  };
  const store =
    settings.credentialsShared === "ssm" && o.shared !== false
      ? (() => {
          const synced = syncedNow();
          return layeredCredentials([synced, env], synced);
        })()
      : layeredCredentials([env, file]);
  // Addressed by account names (`x`, `x@wren`, `x@<username>`); roles are read below the canary layer.
  if (o.armed === false) return namedStore(store);
  const armed = canaryStore(store, {
    audit: auditFor(settings),
    ...(o.notify ? { notify: o.notify } : {}),
    ...(o.by ? { by: o.by } : {}),
  });
  return namedStore(armed, store);
}

/** Failure dumps stay on this disk this long after they ship (WA-1056). */
const DUMP_KEEP_DAYS = 14;

/** Ships new screenshots to the bucket; null when no bucket is set (they stay local). */
export function shipperFor(
  settings: Settings,
  o: { dry?: boolean } = {},
): (() => Promise<ShipReport>) | null {
  const bucket = settings.shotsBucket;
  if (!bucket) return null;
  // An owner's shots are fenced by its IAM session; an S3-compatible store has no such fence.
  if (settings.shotsEndpoint && !isDefaultOwner(settings.owner))
    throw new Error(
      `owner ${settings.owner}: shots ship to S3 only (SHOTS_ENDPOINT has no per-owner scope)`,
    );
  const artifacts = expandHome(settings.artifactsDir);
  const store = s3BlobStore({
    bucket,
    aws: awsFor(settings),
    ...(settings.shotsEndpoint ? { endpoint: settings.shotsEndpoint } : {}),
  });
  const runs = runsDirFor(settings);
  return async () => {
    // a pack that fails leaves its text file for the next ship
    await packStale(runs).catch((e) =>
      console.warn(`observations not packed: ${e instanceof Error ? e.message : e}`),
    );
    return shipShots({
      roots: [
        {
          name: "artifacts",
          dir: artifacts,
          keep: keepArtifact,
          clear: clearDump,
          clearAfterDays: DUMP_KEEP_DAYS,
        },
        { name: "recordings", dir: expandHome(settings.recordingsDir), keep: keepRecording },
        { name: "runs", dir: runs, keep: keepRun, clear: clearRun },
        // Each closed hour of call bodies, once (call-bodies.ts); the Mac keeps its copy.
        {
          name: "calls",
          dir: bodiesDirOf(siteCallsDirFor(settings)),
          keep: (rel) => closedHour(rel),
        },
      ],
      store,
      ledgerFile: join(artifacts, ".shots-shipped.tsv"),
      machine: `${ownerKeys(settings.owner).shots}${settings.shotsMachine ?? hostname().replace(/\.local$/, "")}`,
      ...o,
    });
  };
}

/** Traces kept for good (src/shots/traces.ts): null when no TRACES_TO is set. */
export function tracesFor(settings: Settings) {
  const to = settings.tracesTo;
  if (!to) return null;
  const machine = settings.shotsMachine ?? hostname().replace(/\.local$/, "");
  const own = expandHome(settings.artifactsDir);
  const dirs = [own, ...settings.traceDirs.map(expandHome)].map((dir) => ({
    name: traceDirName(dir, dir === own),
    dir,
  }));
  const s3 = /^s3:\/\/([^/]+)\/?(.*)$/.exec(to);
  const store = s3
    ? s3TraceStore({
        bucket: s3[1] as string,
        prefix: `${s3[2] ? `${s3[2].replace(/\/?$/, "/")}` : ""}${ownerKeys(settings.owner).shots}`,
        aws: awsFor(settings),
      })
    : dirTraceStore(expandHome(to));
  const base = {
    dirs,
    ledgerFile: join(stateDirFor(settings), "traces-kept.tsv"),
    prefix: `traces/${machine}/`,
  };
  return {
    where: store.where,
    keepDays: settings.tracesKeepDays,
    backup: (o: { dry?: boolean } = {}) => backupTraces({ ...base, store, ...o }),
    scrub: (o: { backup: boolean; log?: (line: string) => void }) => {
      const push = () => backupTraces({ ...base, store });
      return scrubKeptTraces({
        ...base,
        ...o,
        store,
        push,
        under: "traces/",
        doneFile: join(stateDirFor(settings), "traces-scrubbed.tsv"),
        workDir: join(stateDirFor(settings), "traces-scrub-work"),
      });
    },
    sweep: (o: { dry?: boolean } = {}) =>
      sweepTraces({ ...base, keepDays: settings.tracesKeepDays, now: new Date(), ...o }),
    steps: (o: { backup: boolean; out?: string }) =>
      keptTraceSteps({
        ...base,
        store,
        backup: o.backup,
        under: "traces/",
        out: o.out ?? join(stateDirFor(settings), "trace-steps.jsonl"),
        workDir: join(stateDirFor(settings), "traces-steps-work"),
      }),
  };
}

/** Closed profiles' caches trimmed, shared component files cloned (src/browser/profile-trim.ts). */
export function profileTrimFor(settings: Settings, o: { dry?: boolean } = {}) {
  return trimProfiles({
    profilesDir: expandHome(settings.profilesDir),
    ledgerFile: join(stateDirFor(settings), "profiles-cloned.tsv"),
    clone: process.platform === "darwin",
    ...o,
  });
}

/** The operator's run ledgers to the track bucket, their one copy off this Mac (`runs/ledger-ship.ts`); null elsewhere. */
function ledgerShipperFor(settings: Settings): (() => Promise<string[]>) | null {
  const dir = statsDir();
  if (!dir || !settings.trackBucket || !isDefaultOwner(settings.owner)) return null;
  const store = s3TrackStore({ bucket: settings.trackBucket, aws: awsFor(settings) });
  const sent = new Map<string, number>();
  return () => shipLedgers({ dir, put: (k, b, t) => store.put(k, b, t), sent });
}

/**
 * This disk's upkeep, one pass: traces copied then swept, shots shipped then old dumps cleared;
 * once a day (this process's memory), closed profiles trimmed, the ledgers copied off the Mac and,
 * on a Mac, Chrome for Testing updated. One pass at a time: a pass while one runs ends at once. `ship` is for a stop: the shots now.
 */
export function diskUpkeep(
  settings: Settings,
  log: Logger,
): { pass(): Promise<void>; ship(why: string): Promise<void> } {
  const keep = tracesFor(settings);
  const shipper = settings.shotsEveryMinutes > 0 ? shipperFor(settings) : null;
  const err = (e: unknown) => ({ err: e instanceof Error ? e.message : String(e) });
  let shipping: Promise<void> | null = null;
  const ship = (why: string): Promise<void> => {
    if (!shipper) return Promise.resolve();
    shipping ??= shipper()
      .then((r) => {
        if (r.shipped || r.refused || r.cleared)
          log.info({ ...r, unreadable: r.unreadable.length, why }, "shots");
      })
      .catch((e) => log.warn(err(e), "shots"))
      .finally(() => {
        shipping = null;
      });
    return shipping;
  };
  const ledgers = ledgerShipperFor(settings);
  let trimmedAt = 0;
  let chromeAt = 0;
  // Daily: a big ledger sits in Deep Archive, so each re-upload pays an early delete.
  let ledgersAt = 0;
  let busy = false;
  const pass = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    await (async () => {
      // local only: runs while the network is held
      if (Date.now() - trimmedAt >= 86_400_000) {
        trimmedAt = Date.now();
        await profileTrimFor(settings)
          .then((r) => {
            if (r.removed.length || r.cloned || r.cloneError)
              log.info({ lines: trimWording(r, false) }, "profiles trimmed");
          })
          .catch((e) => log.warn(err(e), "profiles trim"));
      }
      if (await holding(log)) return;
      if (
        process.platform === "darwin" &&
        settings.chromeBuild === "testing" &&
        Date.now() - chromeAt >= 86_400_000
      ) {
        chromeAt = Date.now();
        await import("../browser/chrome-testing.js")
          .then((m) => m.updateChrome())
          .then((r) => {
            if (r.installed || r.removed.length) log.info(r, "chrome for testing");
          })
          .catch((e) => log.warn(err(e), "chrome for testing"));
      }
      if (ledgers && Date.now() - ledgersAt >= 86_400_000) {
        ledgersAt = Date.now();
        await ledgers()
          .then((shipped) => {
            if (shipped.length) log.info({ shipped }, "ledgers");
          })
          .catch((e) => log.warn(err(e), "ledgers"));
      }
      if (keep)
        await (async () => {
          const r = await keep.backup();
          const swept = await keep.sweep();
          if (r.shipped || r.refused || swept.removed)
            log.info({ ...r, unreadable: r.unreadable.length, swept }, "traces");
        })().catch((e) => log.warn(err(e), "traces"));
      await ship("timer");
    })()
      .catch((e) => log.warn(err(e), "disk upkeep"))
      .finally(() => {
        busy = false;
      });
  };
  return { pass, ship };
}

/** `diskUpkeep` every SHOTS_EVERY_MINUTES (at least 15) and a minute after start. */
export function keepDiskOnTimer(
  settings: Settings,
  log: Logger,
): { ship(why: string): Promise<void> } {
  const disk = diskUpkeep(settings, log);
  const tick = () => void disk.pass();
  setInterval(tick, Math.max(settings.shotsEveryMinutes, 15) * 60_000).unref();
  setTimeout(tick, 60_000).unref();
  return disk;
}

export interface ProbeTargets {
  dir: string;
  root: string;
  sites: Pick<SiteFacade, "call" | "list">;
  prove: (name: string, plan: Record<string, unknown>) => Promise<Proof>;
}

/**
 * Weekly (U17): each site's who-am-I call and a re-proof of each flow with a `.plan.json`,
 * one typed row each in the probe ledger (`runs/probes.ts`). A pass runs only when due.
 */
export function probeUpkeep(log: Logger, o: ProbeTargets): () => Promise<void> {
  let busy = false;
  return async () => {
    if (busy) return;
    busy = true;
    await (async () => {
      if (await holding(log)) return;
      const { probeDue } = await import("../runs/probes.js");
      if (!probeDue(o.dir)) return;
      const rows = await runProbe(o);
      const bad = rows.filter((r) => r.state !== "ready" && r.state !== "unchecked");
      if (bad.length) log.warn({ bad: bad.map((r) => `${r.kind} ${r.name}: ${r.state}`) }, "probe");
      else log.info({ rows: rows.length }, "probe: all ready");
    })()
      .catch((err) => log.warn({ err: err instanceof Error ? err.message : String(err) }, "probe"))
      .finally(() => {
        busy = false;
      });
  };
}

/** One probe pass, recorded; what `autobrowse probe` and the timer run. */
export async function runProbe(o: {
  dir: string;
  root: string;
  sites?: Pick<SiteFacade, "call" | "list">;
  prove?: (name: string, plan: Record<string, unknown>) => Promise<Proof>;
  /** Accounts that keep their own token for a site; default: `heldAccounts` over this process's env. */
  accounts?: ReadonlyArray<{ site: string; account: string }>;
}): Promise<ProbeRow[]> {
  const { heldAccounts, recordProbes, siteProbeRow } = await import("../runs/probes.js");
  const rows: ProbeRow[] = [];
  if (o.sites) {
    const { checkSite } = await import("../sites/facade.js");
    const { SITES } = await import("../sites/index.js");
    const oauth = SITES.flatMap((x) =>
      "oauth" in x.auth ? [{ site: x.site, refreshToken: x.auth.oauth.refreshToken }] : [],
    );
    const env = process.env;
    const accounts = o.accounts ?? heldAccounts(oauth, Object.keys(env), (n) => env[n]);
    const sites = o.sites;
    const at = new Date().toISOString();
    const list = await sites.list();
    const checks = await Promise.all(list.map((r) => checkSite(sites, r)));
    rows.push(...checks.map((c) => siteProbeRow(c, at)));
    // Each account's own token too, as `site@ACCOUNT`: a copy only the policy skips can die unseen.
    for (const { site, account } of accounts) {
      const r = list.find((x) => x.site === site);
      if (!r) continue;
      const c = await checkSite(sites, r, account);
      rows.push(siteProbeRow({ ...c, site: `${site}@${account}` }, at));
    }
  }
  if (o.prove) {
    const { reproofPlanned } = await import("../workflows/registry.js");
    rows.push(...(await reproofPlanned(o.root, o.prove)));
  }
  recordProbes(o.dir, rows);
  return rows;
}

/** Weekly: ported routes whose OpenCLI file changed open a task each (WA-1251.6). A pass runs only when due. */
export async function upstreamUpkeep(log: Logger): Promise<void> {
  await (async () => {
    const { portedOf, taskChanges, upstreamChanges, upstreamDue } = await import(
      "../sites/upstream.js"
    );
    if (!upstreamDue()) return;
    const { SITES } = await import("../sites/index.js");
    const changed = await upstreamChanges(portedOf(SITES));
    const tasks = await taskChanges(changed);
    if (tasks.length) log.warn({ tasks }, "upstream: ported files changed");
  })().catch((err) =>
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "upstream"),
  );
}

/** Where every secret use is written: next to the credential file, 0600, one JSON line each. */
/** The ledgers live beside the credential file, one hash-chained JSONL each (`autobrowse ledger verify`). */
export function ledgerPath(
  settings: Settings,
  name: "audit" | "spend" | "steps" | "charges" | "cards-on-file",
): string {
  return join(dirname(expandHome(settings.credentialsFile)), `${name}.jsonl`);
}

/** The owner's state folder: where the credentials file lives, and every ledger beside it. */
/** Notices to the ops lane, an owner's named; none without its webhook. */
export function noticeFor(settings: Settings): { notice?: OpsLane } {
  const ops = opsLane(httpClient());
  if (!ops) return {};
  const who = isDefaultOwner(settings.owner) ? "" : `[${settings.owner}] `;
  return { notice: (text, o) => ops(`${who}${text}`, o) };
}

export const stateDirFor = (settings: Settings): string =>
  dirname(expandHome(settings.credentialsFile));

/** Run history (src/runs/log.ts): one folder per site, kept for good. */
export const runsDirFor = (settings: Settings): string => join(stateDirFor(settings), "runs");
/** Minted access tokens the desk and every CLI run on this machine share. */
export const mintedTokensFor = (settings: Settings) =>
  fileMintedTokens(join(stateDirFor(settings), "access-tokens.json"));

/** Walks built from runs (src/walks): `walks/<site>/<name>.json`. */
export const walksDirFor = (settings: Settings): string => join(stateDirFor(settings), "walks");

/** Installed mods (src/mods): `mods/<dir>/`, beside the owner's own walks. */
export const modsDirFor = (settings: Settings): string => join(stateDirFor(settings), "mods");

/** The owner's own sign-ins as data (src/mods/login.ts): `logins/<site>.json`. */
export const loginsDirFor = (settings: Settings): string => join(stateDirFor(settings), "logins");

/** Add the repo's sign-in walks, then the owner's data logins, installed mods' and sign-in walks, to `SITE_LOGINS`; every entry point, after `boot()`. */
export const loadDataLogins = (settings: Settings): void => {
  // first: a repo sign-in walk beats the state dir's data login or cut walk for its site
  addSiteLogins(repoWalkLogins(undefined, walksDirFor(settings)), { builtIn: true });
  registerDataLogins(loginsDirFor(settings), modsDirFor(settings));
  addSiteLogins(walkLogins(walksDirFor(settings)));
};

/** The owner's learned screens, then installed mods' (src/mods). */
export const screensFor = (settings: Settings): LearnedScreens =>
  withModScreens(fileScreens(expandHome(settings.screensFile)), modScreens(modsDirFor(settings)));

/** The owner's fixes, then installed mods' (src/mods). */
export const fixesFor = (settings: Settings): Fixes =>
  withModFixes(fileFixes(expandHome(settings.fixesFile)), modFixes(modsDirFor(settings)));

/** Every model call, one file per month (src/llm/ledger.ts). */
export const llmCallsDirFor = (settings: Settings): string => join(stateDirFor(settings), "llm");

/** Every flow run (src/runs/flows.ts): `flows/flows-YYYY-MM.jsonl`, the `deps/stats` default after `boot`. */
export const flowRunsDirFor = (settings: Settings): string => join(stateDirFor(settings), "flows");

/** The weekly probe's rows (`runs/probes.ts`): `probes/probes-YYYY-MM.jsonl`. */
export const probesDirFor = (settings: Settings): string => join(stateDirFor(settings), "probes");

/** Every try of a `sites`/`desk` call (src/runs/calls.ts): `calls/calls-YYYY-MM.jsonl`, kept for good. */
export const siteCallsDirFor = (settings: Settings): string => join(stateDirFor(settings), "calls");

/**
 * What each keyed write left on this machine (`sites/send-journal.ts`): one file per send key,
 * beside the done-acts files the legs guard themselves with. `sites` (box) and `desk` (Mac) each
 * keep their own.
 */
export const sendJournalFor = (settings: Settings): SendJournal =>
  fileSendJournal(join(expandHome(settings.artifactsDir), "sends"));

export function stepLedgerFor(settings: Settings): StepLedger {
  return fileStepLedger(ledgerPath(settings, "steps"));
}

export function auditFor(settings: Settings): SecretAudit {
  return fileAudit(ledgerPath(settings, "audit"));
}

/**
 * Every state each credential has had: a version per change, one SSM
 * parameter per site under <owner's path>/history (one level down, so
 * env listings and the box's deploy never see it). `creds history`, `creds restore`.
 */
export function credentialHistoryFor(
  settings: Settings,
  ssm: SSMClient = ssmFor(settings),
): CredentialHistory {
  return ssmCredentialHistory(ssm, `${ownerKeys(settings.owner).ssm}/history`);
}
