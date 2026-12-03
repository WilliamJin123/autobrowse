import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { capture, captureBusy, watchCaptures } from "./capture.js";

const fakePage = () => ({}) as Page;
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("capture gate", () => {
  it("runs a page's captures one at a time, in order", async () => {
    const page = fakePage();
    const log: string[] = [];
    const shoot = (name: string, ms: number) =>
      capture(page, async () => {
        log.push(`${name}+`);
        await later(ms);
        log.push(`${name}-`);
        return name;
      });
    const got = await Promise.all([shoot("a", 20), shoot("b", 1), shoot("c", 5)]);
    expect(got).toEqual(["a", "b", "c"]);
    expect(log).toEqual(["a+", "a-", "b+", "b-", "c+", "c-"]);
  });

  it("leaves other pages free", async () => {
    const one = fakePage();
    const two = fakePage();
    const log: string[] = [];
    await Promise.all([
      capture(one, async () => {
        await later(20);
        log.push("one");
      }),
      capture(two, async () => {
        log.push("two");
      }),
    ]);
    expect(log).toEqual(["two", "one"]);
  });

  it("tells watchers each start and end, with the caller; a failed capture frees the gate", async () => {
    const page = fakePage();
    const seen: string[] = [];
    const unwatch = watchCaptures(page, (on, by) => seen.push(`${on ? "on" : "off"}:${by}`));
    const failed = capture(
      page,
      async () => {
        throw new Error("shot failed");
      },
      "proof",
    );
    expect(captureBusy(page)).toBe(true);
    await expect(failed).rejects.toThrow("shot failed");
    await capture(page, async () => undefined, "live");
    expect(captureBusy(page)).toBe(false);
    unwatch();
    await capture(page, async () => undefined);
    expect(seen).toEqual(["on:proof", "off:proof", "on:live", "off:live"]);
  });
});
