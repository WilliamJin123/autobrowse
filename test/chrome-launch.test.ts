import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { chromeFlags, chromeLaunch, PLAYWRIGHT_DISABLED } from "../src/browser/chrome-launch.js";

describe("chrome launch config", () => {
  it("gives the switches, then extra; one --disable-features holds every list", () => {
    const flags = chromeFlags({ lang: "en-US", disableFeatures: ["X"], extra: ["--y"] });
    expect(flags[0]).toBe("--lang=en-US");
    expect(flags.at(-1)).toBe("--y");
    const off = flags.filter((f) => f.startsWith("--disable-features="));
    expect(off).toHaveLength(1);
    expect(off[0]?.split("=")[1]?.split(",")).toEqual(
      expect.arrayContaining([...PLAYWRIGHT_DISABLED, "X"]),
    );
  });
  it("never takes the Mac's sound: no output, not a media player", () => {
    expect(chromeFlags()).toContain("--disable-audio-output");
    expect(chromeFlags().join()).toContain("HardwareMediaKeyHandling");
  });
  it("carries Playwright's whole list (a new Playwright: copy its list)", () => {
    const from = createRequire(createRequire(import.meta.url).resolve("playwright"));
    const core = dirname(from.resolve("playwright-core/package.json"));
    const list = /disabledFeatures = \[([\s\S]*?)\]\.filter/.exec(
      readFileSync(join(core, "lib/coreBundle.js"), "utf8"),
    )?.[1];
    const theirs = [...(list ?? "").matchAll(/^\s*"(\w+)"/gm)].map((m) => m[1]);
    expect(theirs.length).toBeGreaterThan(5);
    expect(PLAYWRIGHT_DISABLED).toEqual(expect.arrayContaining(theirs));
  });
  it("refuses an unknown key", () => {
    expect(chromeLaunch.safeParse({ language: "en" }).success).toBe(false);
  });
});
