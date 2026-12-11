/**
 * Drift: a name whose value on this machine (the env file) differs from the shared store.
 * The synced store reads this machine first, so a drift never shows on its own: this
 * finds each one and says which side history calls newer. Names only, never a value.
 * Born of WA-1671: an X refresh token rolled here while the store refused writes; the
 * fleet's copy was dead for two days and nothing said so.
 */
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
}

export async function envDrift(d: DriftDeps): Promise<Drift[]> {
  const names = (await d.local.list()).map((e) => e.name).filter((n) => !d.skip.has(n));
  if (!names.length) return [];
  const [mine, theirs] = await Promise.all([d.local.getMany(names), d.shared.getMany(names)]);
  const pending = new Set(d.unshared());
  const out: Drift[] = [];
  for (const name of names) {
    const here = mine[name];
    const there = theirs[name];
    // Only here: a new name `env push` has not sent. Not a drift.
    if (here === undefined || there === undefined || here === there) continue;
    if (pending.has(name)) {
      out.push({ name, verdict: "unshared" });
      continue;
    }
    const past = await d.versions(name);
    out.push({ name, verdict: past.some((v) => v.value === here) ? "store-newer" : "unknown" });
  }
  // Minted here, store unchanged but unreachable or refused: still not shared.
  for (const name of pending)
    if (!out.some((o) => o.name === name) && !d.skip.has(name) && mine[name] !== theirs[name])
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
