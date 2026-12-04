import { describe, expect, it } from "vitest";
import { claudeFlags, claudeLaunch } from "../src/claude/launch.js";

describe("claude launch config", () => {
  it("maps each key to its flag: values, lists by comma, repeats, switches, then extra", () => {
    expect(
      claudeFlags({
        model: "sonnet",
        continue: true,
        forkSession: false,
        fallbackModel: ["opus", "haiku"],
        addDir: ["/a", "/b"],
        extra: ["--verbose"],
      }),
    ).toEqual([
      "--model",
      "sonnet",
      "--fallback-model",
      "opus,haiku",
      "--continue",
      "--add-dir",
      "/a",
      "--add-dir",
      "/b",
      "--verbose",
    ]);
    expect(claudeFlags({})).toEqual([]);
  });
  it("refuses an unknown key and a bad effort", () => {
    expect(claudeLaunch.safeParse({ modle: "x" }).success).toBe(false);
    expect(claudeLaunch.safeParse({ effort: "huge" }).success).toBe(false);
  });
});
