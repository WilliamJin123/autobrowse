import { existsSync, mkdirSync, mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sweepOld } from "../src/app/task-resume.js";
import { orphanBrowsers, reapCodeSignClones, reapOrphans } from "../src/browser/reap.js";

const dir = "/home/u/.config/autobrowse/profiles";
const procs = [
  // Owner died: the root went to init.
  { pid: 10, ppid: 1, command: `/chrome --user-data-dir=${dir}/npm --headless` },
  { pid: 11, ppid: 10, command: `/chrome --type=renderer --user-data-dir=${dir}/npm` },
  // Owner alive: an explore server still holds it.
  { pid: 20, ppid: 500, command: `/chrome --user-data-dir=${dir}/langfuse` },
  // A person's own Chrome, not ours.
  { pid: 30, ppid: 1, command: "/chrome --user-data-dir=/Users/u/Library/Chrome" },
];

describe("orphaned browsers", () => {
  it("only roots on our profiles whose owner died", () => {
    expect(orphanBrowsers(procs, `${dir}/`, 4242)).toEqual([{ pid: 10, profile: "npm" }]);
  });
  it("a background-launched root is init's child: its named owner decides", () => {
    const relay = { pid: 600, ppid: 500, command: "node background-launch.js /tmp/args" };
    const owned = {
      pid: 60,
      ppid: 1,
      command: `/chrome --user-data-dir=${dir}/x --autobrowse-owner=600`,
    };
    const lost = {
      pid: 70,
      ppid: 1,
      command: `/chrome --user-data-dir=${dir}/y --autobrowse-owner=999`,
    };
    expect(orphanBrowsers([relay, owned, lost], dir, 4242)).toEqual([{ pid: 70, profile: "y" }]);
  });
  it("never in a container where we are init: ppid 1 is then our own", () => {
    expect(orphanBrowsers(procs, dir, 1)).toEqual([]);
  });
  it("stops them, and a dry run only names them", async () => {
    const killed: number[] = [];
    const o = { procs: async () => procs, kill: (pid: number) => void killed.push(pid) };
    expect(await reapOrphans(dir, { ...o, dry: true })).toHaveLength(1);
    expect(killed).toEqual([]);
    expect(await reapOrphans(dir, o)).toEqual([{ pid: 10, profile: "npm" }]);
    expect(killed).toEqual([10]);
  });
});

describe("Chrome app copies a killed Chrome left", () => {
  const rig = () => {
    const root = mkdtempSync(join(tmpdir(), "clones-"));
    const old = Date.now() / 1000 - 3600;
    for (const c of ["code_sign_clone.HELD", "code_sign_clone.LEFT", "code_sign_clone.NEW"]) {
      const d = join(root, "com.google.Chrome.code_sign_clone", c);
      mkdirSync(join(d, "Google Chrome.app"), { recursive: true });
      if (c !== "code_sign_clone.NEW") utimesSync(d, old, old);
    }
    return root;
  };
  const procs = async () => [
    { pid: 7, ppid: 1, command: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
    { pid: 8, ppid: 7, command: "/x/Google Chrome Helper --type=renderer" },
  ];
  it("removes an old copy no running Chrome maps; keeps the held one and a new one", async () => {
    const root = rig();
    let asked: number[] = [];
    const gone = await reapCodeSignClones({
      root,
      procs,
      openFiles: async (pids) => {
        asked = pids;
        // a directory handle on the copy itself: no trailing slash (Chrome 158 holds it so)
        return `p7\nn${root}/com.google.Chrome.code_sign_clone/code_sign_clone.HELD\n`;
      },
    });
    expect(asked).toEqual([7]);
    expect(gone.map((g) => g.split("/").at(-1))).toEqual(["code_sign_clone.LEFT"]);
    expect(
      existsSync(join(root, "com.google.Chrome.code_sign_clone", "code_sign_clone.HELD")),
    ).toBe(true);
    expect(existsSync(join(root, "com.google.Chrome.code_sign_clone", "code_sign_clone.NEW"))).toBe(
      true,
    );
  });
  it("lsof fails: nothing goes", async () => {
    const root = rig();
    const gone = await reapCodeSignClones({
      root,
      procs,
      openFiles: async () => {
        throw new Error("lsof: no");
      },
    });
    expect(gone).toEqual([]);
  });
});

describe("old task dirs", () => {
  it("go after a month untouched; a fresh one and the skipped one stay", () => {
    const root = mkdtempSync(join(tmpdir(), "tasks-"));
    const month = 31 * 86_400;
    for (const n of ["old", "fresh", "mine"]) mkdirSync(join(root, n, "bin"), { recursive: true });
    for (const n of ["old", "mine"]) {
      const t = Date.now() / 1000 - month;
      utimesSync(join(root, n, "bin"), t, t);
      utimesSync(join(root, n), t, t);
    }
    expect(sweepOld(root, Date.now(), join(root, "mine"))).toBe(1);
    expect(existsSync(join(root, "old"))).toBe(false);
    expect(existsSync(join(root, "fresh"))).toBe(true);
    expect(existsSync(join(root, "mine"))).toBe(true);
  });
});
