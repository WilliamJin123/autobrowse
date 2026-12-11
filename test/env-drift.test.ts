import { memoryEnvStore } from "credvault";
import { describe, expect, it } from "vitest";
import { envDrift } from "../src/app/env-drift.js";

describe("envDrift", () => {
  const history: Record<string, string[]> = {
    OLD: ["a1", "a2"],
    HAND: ["s1"],
    ROLLED: ["r1", "r2"],
  };
  const run = (
    local: Record<string, string>,
    shared: Record<string, string>,
    unshared: string[] = [],
  ) =>
    envDrift({
      local: memoryEnvStore(local),
      shared: memoryEnvStore(shared),
      versions: async (n) => (history[n] ?? []).map((value) => ({ value })),
      unshared: () => unshared,
      skip: new Set(["MINE"]),
    });

  it("calls each differing name by which side history says is newer", async () => {
    const rows = await run(
      { SAME: "x", OLD: "a1", HAND: "h", ROLLED: "r9", MINE: "m", ONLY_HERE: "o" },
      { SAME: "x", OLD: "a2", HAND: "s1", ROLLED: "r2", MINE: "box" },
      ["ROLLED"],
    );
    expect(rows).toEqual([
      { name: "HAND", verdict: "unknown" },
      { name: "OLD", verdict: "store-newer" },
      { name: "ROLLED", verdict: "unshared" },
    ]);
  });

  it("finds nothing when both sides agree", async () => {
    expect(await run({ A: "1" }, { A: "1", B: "2" })).toEqual([]);
  });

  it("decrypts a name again only when its store version moved", async () => {
    const shared = memoryEnvStore({ A: "1", B: "2" });
    const ver: Record<string, number> = { A: 1, B: 1 };
    let reads = 0;
    const counted = {
      ...shared,
      list: async () =>
        (await shared.list()).map((l) => ({ ...l, version: ver[l.name] as number })),
      getMany: async (n: string[]) => {
        reads += n.length;
        return shared.getMany(n);
      },
    };
    const map = new Map<string, { version: number; sha: string }>();
    const seen = {
      get: (n: string) => map.get(n),
      set: (n: string, version: number, sha: string) => void map.set(n, { version, sha }),
      save() {},
    };
    const go = (local: Record<string, string>) =>
      envDrift({
        local: memoryEnvStore(local),
        shared: counted,
        versions: async () => [],
        unshared: () => [],
        skip: new Set(),
        seen,
      });
    expect(await go({ A: "1", B: "2" })).toEqual([]);
    expect(reads).toBe(2);
    // nothing moved: no read; a changed local value still shows as drift
    expect(await go({ A: "1", B: "9" })).toEqual([{ name: "B", verdict: "unknown" }]);
    expect(reads).toBe(2);
    // the store moved A: only A is read
    await shared.put("A", "5", { replace: true });
    ver.A = 2;
    expect(await go({ A: "1", B: "2" })).toEqual([{ name: "A", verdict: "unknown" }]);
    expect(reads).toBe(3);
  });
});
