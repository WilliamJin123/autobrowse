import { describe, expect, it } from "vitest";
import { chromeFlags, chromeLaunch } from "../src/browser/chrome-launch.js";

describe("chrome launch config", () => {
  it("gives the switches, then extra", () => {
    expect(
      chromeFlags({
        lang: "en-US",
        disableFeatures: ["Translate", "MediaRouter"],
        extra: ["--mute-audio"],
      }),
    ).toEqual(["--lang=en-US", "--disable-features=Translate,MediaRouter", "--mute-audio"]);
    expect(chromeFlags()).toEqual([]);
  });
  it("refuses an unknown key", () => {
    expect(chromeLaunch.safeParse({ language: "en" }).success).toBe(false);
  });
});
