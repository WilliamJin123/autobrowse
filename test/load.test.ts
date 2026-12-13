import { describe, expect, it } from "vitest";
import { liveMbOf, loadOf } from "../src/browser/load.js";

describe("load", () => {
  it("counts a browser on any profile folder, tagged with its job; helpers and a plain Chrome are left out", () => {
    const procs = [
      { pid: 10, ppid: 1, rss: 100, age: 5, command: "/chrome --user-data-dir=/tmp/careers/a" },
      { pid: 11, ppid: 10, command: "/chrome --type=renderer --user-data-dir=/tmp/careers/a" },
      { pid: 20, ppid: 2, command: "/chrome --user-data-dir=/u/.config/autobrowse/profiles/x" },
      { pid: 30, ppid: 1, command: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
    ];
    const v = loadOf(procs, new Map([[10, "careers/apply"]]), { level: "ok", freePct: 40 });
    expect(v).toEqual({
      memory: { level: "ok", freePct: 40 },
      liveMb: 0,
      browsers: [
        { pid: 10, dir: "/tmp/careers/a", job: "careers/apply", age: 5, rssKb: 100 },
        { pid: 20, dir: "/u/.config/autobrowse/profiles/x", job: null, age: 0, rssKb: 0 },
      ],
    });
  });

  it("counts Autobrowse Live from its fresh memory file only", () => {
    const now = 1_000_000;
    expect(liveMbOf(JSON.stringify({ v: 1, at: now - 5_000, mb: 640 }), now)).toBe(640);
    expect(liveMbOf(JSON.stringify({ v: 1, at: now - 120_000, mb: 640 }), now)).toBe(0);
    expect(liveMbOf(null, now)).toBe(0);
    expect(liveMbOf("{half", now)).toBe(0);
  });
});
