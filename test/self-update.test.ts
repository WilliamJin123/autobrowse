import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runIn, selfUpdate, type UpdateDeps } from "../src/app/self-update.js";

let dir = "";
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
const commit = (file: string, text: string) => {
  writeFileSync(join(dir, file), text);
  git("add", "-A");
  git("commit", "-qm", file);
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "self-update-"));
  mkdirSync(join(dir, "src"));
  git("init", "-qb", "main");
  commit("src/a.ts", "1");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const worker = async (over: Partial<UpdateDeps> = {}) => {
  const deps = {
    run: runIn(dir),
    loads: vi.fn(async () => {}),
    held: async () => false,
    exit: vi.fn(),
    say: vi.fn(),
    alert: vi.fn(async () => {}),
    ...over,
  };
  const look = selfUpdate(deps);
  await look();
  return { ...deps, look };
};

it("exits on a new commit that loads", async () => {
  const d = await worker();
  expect(d.exit).not.toHaveBeenCalled();
  commit("src/a.ts", "2");
  await d.look();
  expect(d.loads).toHaveBeenCalledOnce();
  expect(d.exit).toHaveBeenCalledOnce();
});

it("ignores a commit that ships nothing", async () => {
  const d = await worker();
  commit("README.md", "docs");
  await d.look();
  expect(d.exit).not.toHaveBeenCalled();
});

it("waits while edits are uncommitted, then updates", async () => {
  const d = await worker();
  commit("src/a.ts", "2");
  writeFileSync(join(dir, "src/a.ts"), "half done");
  await d.look();
  expect(d.exit).not.toHaveBeenCalled();
  commit("src/a.ts", "3");
  await d.look();
  expect(d.exit).toHaveBeenCalledOnce();
});

it("keeps running and alerts once when a commit does not load, then takes the fix", async () => {
  let good = false;
  const d = await worker({
    loads: async () => {
      if (!good) throw new Error("SyntaxError");
    },
  });
  commit("src/a.ts", "broken");
  await d.look();
  await d.look();
  expect(d.alert).toHaveBeenCalledOnce();
  expect(d.exit).not.toHaveBeenCalled();
  good = true;
  commit("src/a.ts", "fixed");
  await d.look();
  expect(d.exit).toHaveBeenCalledOnce();
});

it("tries a refused commit again after 10 minutes, with no second alert", async () => {
  let good = false;
  let now = 0;
  const loads = vi.fn(async () => {
    if (!good) throw new Error("invalid settings");
  });
  const d = await worker({ loads, now: () => now });
  commit("src/a.ts", "2");
  await d.look();
  now += 9 * 60_000;
  await d.look();
  expect(loads).toHaveBeenCalledTimes(1);
  now += 60_000;
  await d.look();
  expect(loads).toHaveBeenCalledTimes(2);
  expect(d.alert).toHaveBeenCalledOnce();
  good = true; // the setting is fixed, the commit is the same
  now += 10 * 60_000;
  await d.look();
  expect(d.exit).toHaveBeenCalledOnce();
});

it("waits on a metered network", async () => {
  const d = await worker({ held: async () => true });
  commit("src/a.ts", "2");
  await d.look();
  expect(d.exit).not.toHaveBeenCalled();
});
