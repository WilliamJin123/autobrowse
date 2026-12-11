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
});
