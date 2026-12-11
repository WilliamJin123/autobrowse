/**
 * Drift: a name whose value on this machine (the env file) differs from the shared store.
 * The synced store reads this machine first, so a drift never shows on its own: this
 * finds each one and says which side history calls newer. Names only, never a value.
 * Born of WA-1671: an X refresh token rolled here while the store refused writes; the
 * fleet's copy was dead for two days and nothing said so.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { EnvStore } from "credvault";

export type DriftVerdict =
  /** This machine holds a value the store replaced: a rotation that never reached here. */
  | "store-newer"
  /** Minted here while the store refused it, and the store changed since: prove before either wins. */
  | "unshared"
  /** This machine's value was never in the store: set by hand here; needs a yes. */
  | "unknown";

export interface Drift {
  name: string;
  verdict: DriftVerdict;
}

export interface DriftDeps {
  local: EnvStore;
  shared: EnvStore;
  /** Every value the store held for a name, oldest first. */
  versions: (name: string) => Promise<Array<{ value: string }>>;
  /** Names minted here that the store has not taken yet. */
  unshared: () => string[];
  /** Names each machine keeps as its own (MACHINE_LOCAL): never a drift. */
  skip: ReadonlySet<string>;
  /** The store's value seen per name at a version, as a hash: a name whose version did not move is not decrypted again. */
  seen?: SeenHashes;
}

/** Store version and value hash per name; never a value. */
export interface SeenHashes {
  get(name: string): { version: number; sha: string } | undefined;
  set(name: string, version: number, sha: string): void;
  save(): void;
}

const sha = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 32);

/** `SeenHashes` in a JSON file (0600). Each SSM read is a KMS decrypt: 12-10 a whole-store read per run burned 4.5k. */
export function seenHashesFile(path: string): SeenHashes {
  let map: Record<string, { version: number; sha: string }> = {};
  try {
    if (existsSync(path)) map = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  let dirty = false;
  return {
    get: (name) => map[name],
    set(name, version, h) {
      if (map[name]?.version === version && map[name]?.sha === h) return;
      map[name] = { version, sha: h };
      dirty = true;
    },
    save() {
      if (!dirty) return;
      writeFileSync(`${path}.tmp`, `${JSON.stringify(map, null, 1)}\n`, { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
      dirty = false;
    },
  };
}

export async function envDrift(d: DriftDeps): Promise<Drift[]> {
  const names = (await d.local.list()).map((e) => e.name).filter((n) => !d.skip.has(n));
  if (!names.length) return [];
  const [mine, listing] = await Promise.all([d.local.getMany(names), d.shared.list()]);
  const version = new Map(listing.map((l) => [l.name, l.version]));
  // Same version as last seen: the hash answers, no decrypt. Else read it.
  const differs = new Map<string, boolean>();
  const toRead: string[] = [];
  for (const name of names) {
    const here = mine[name];
    if (here === undefined || !version.has(name)) continue;
    const v = version.get(name);
    const was = d.seen?.get(name);
    if (v !== undefined && was?.version === v) differs.set(name, was.sha !== sha(here));
    else toRead.push(name);
  }
  if (toRead.length) {
    const theirs = await d.shared.getMany(toRead);
    for (const name of toRead) {
      const there = theirs[name];
      if (there === undefined) continue;
      differs.set(name, there !== mine[name]);
      const v = version.get(name);
      if (v !== undefined) d.seen?.set(name, v, sha(there));
    }
    d.seen?.save();
  }
  const pending = new Set(d.unshared());
  const out: Drift[] = [];
  for (const name of names) {
    // Only here: a new name `env push` has not sent. Not a drift.
    if (!differs.get(name)) continue;
    if (pending.has(name)) {
      out.push({ name, verdict: "unshared" });
      continue;
    }
    const here = mine[name];
    const past = await d.versions(name);
    out.push({ name, verdict: past.some((v) => v.value === here) ? "store-newer" : "unknown" });
  }
  // Minted here, store unchanged but unreachable or refused: still not shared.
  for (const name of pending)
    if (!out.some((o) => o.name === name) && !d.skip.has(name) && differs.get(name))
      out.push({ name, verdict: "unshared" });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** What fixes each verdict, as one line a person can run. */
export function driftFix(x: Drift): string {
  switch (x.verdict) {
    case "store-newer":
      return `autobrowse env drift --fix (pulls ${x.name})`;
    case "unshared":
      return `prove which copy is live, then: autobrowse env push ${x.name} --confirm (this machine wins) or autobrowse env pull ${x.name} --confirm (the store wins)`;
    case "unknown":
      return `ask the owner which is right, then env push or env pull ${x.name} --confirm`;
  }
}
