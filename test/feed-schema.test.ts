// The queue feed contract (feed/queue-feed.mjs): the generated JSON Schema is current, and every hub fixture feed passes it.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM, no types
import { Feed, feedProblem } from "../feed/queue-feed.mjs";
import { feeds } from "./fixtures/hub-feeds.mjs";

describe("queue feed schema", () => {
  it("queue-feed.schema.json is generated from queue-feed.mjs", () => {
    expect(() =>
      execFileSync(process.execPath, ["feed/gen.mjs", "--check"], { stdio: "pipe" }),
    ).not.toThrow();
  });
  it("keeps fields it does not know and names the first problem", () => {
    const f = {
      v: 1,
      source: "x",
      label: "X",
      updatedAt: "2026-12-06T10:00:00Z",
      everySec: 60,
      items: [{ id: "a", title: "A", tier: "A", more: { n: 1 } }],
      newField: 1,
    };
    expect(Feed.parse(f).items[0].more).toEqual({ n: 1 });
    expect(feedProblem(f)).toBeNull();
    expect(feedProblem({ ...f, items: [{ title: "A" }] })).toMatch(/^items\.0\.id/);
    expect(
      feedProblem({
        ...f,
        columns: [{ k: "tier", l: "Tier" }],
        items: [{ id: "a", title: "A", tier: { x: 1 } }],
      }),
    ).toMatch(/^items\.0\.tier: column tier/);
  });
  it("every fixture feed with v1 passes, apart from the ones made bad on purpose", () => {
    const bad: string[] = [];
    for (const state of ["typical", "empty", "one", "many", "long", "partial", "stale", "worst"])
      for (const [src, f] of Object.entries(feeds(state) as Record<string, unknown>))
        if (f && typeof f === "object" && (f as { v?: unknown }).v === 1) {
          const p = feedProblem(f);
          if (p) bad.push(`${state}.${src}: ${p}`);
        }
    // partial: a bare done row with a bad date, on purpose (the hub must still draw it)
    expect(bad).toEqual(["partial.careers: done.2.at: Invalid ISO datetime"]);
  });
});
