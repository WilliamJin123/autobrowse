import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { windowArgs } from "../src/browser/session.js";
import { backArgv, bringBack, chromeOn, readRestore } from "../src/explore/bring-back.js";

const FIXTURE = join(import.meta.dirname, "fixtures", "chrome-session.snss");

describe("the window ⌘⇧O opens", () => {
  it("uses Playwright's keychain: no Safe Storage prompt, its cookies decrypt", () => {
    expect(windowArgs("/p", ["https://a.test/"], true)).toEqual([
      "--user-data-dir=/p",
      "--no-first-run",
      "--use-mock-keychain",
      "--password-store=basic",
      "--disable-infobars",
      "https://a.test/",
    ]);
  });
});

describe("backArgv", () => {
  it("drops the one-shot flags and reruns live on the same port", () => {
    expect(
      backArgv(
        [
          "explore",
          "x",
          "--url",
          "https://x.test",
          "--headed",
          "--window",
          "left",
          "--new-password",
          "p",
          "--hold",
        ],
        4100,
        "/r.json",
      ),
    ).toEqual(["explore", "x", "--hold", "--live", "--port", "4100", "--restore", "/r.json"]);
  });
  it("takes = forms and a bare --window", () => {
    expect(
      backArgv(
        ["explore", "x", "--port=9", "--window", "--background", "--fresh", "--teach"],
        1,
        "/r",
      ),
    ).toEqual(["explore", "x", "--teach", "--live", "--port", "1", "--restore", "/r"]);
  });
});

describe("chromeOn", () => {
  const ps = () =>
    [
      "  11 /Chrome --user-data-dir=/p/one --no-first-run",
      "  12 /Chrome Helper --type=renderer --user-data-dir=/p/one",
      "  13 /Chrome --user-data-dir=/p/one-two",
      "  14 /Chrome --user-data-dir=/p/one",
      "  15 node other",
    ].join("\n");
  it("finds the browser process on that exact profile, never a helper or a longer path", () => {
    expect(chromeOn("/p/one", ps)).toEqual([11, 14]);
    expect(chromeOn("/p/none", ps)).toEqual([]);
  });
});

describe("bringBack", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function setup(session?: Buffer | "fixture") {
    const dir = mkdtempSync(join(tmpdir(), "ab-back-"));
    dirs.push(dir);
    const profileDir = join(dir, "profile");
    const sessions = join(profileDir, "Default", "Sessions");
    mkdirSync(sessions, { recursive: true });
    if (session === "fixture") copyFileSync(FIXTURE, join(sessions, "Session_1"));
    else if (session) writeFileSync(join(sessions, "Session_1"), session);
    writeFileSync(
      join(dir, "explore-4100.json"),
      JSON.stringify({
        port: 4100,
        pid: 777,
        site: "x",
        moved: {
          profileDir,
          urls: ["https://moved.test/"],
          argv: ["explore", "x", "--headed"],
        },
      }),
    );
    const ended: Array<[number, number]> = [];
    const posted: object[] = [];
    const logs: string[] = [];
    const deps = {
      dir,
      ps: () =>
        `  55 /Chrome --user-data-dir=${profileDir}\n  56 /Chrome --type=gpu --user-data-dir=${profileDir}`,
      post: async (_port: number, body: object) => {
        posted.push(body);
        return { ok: true, body: "" };
      },
      end: async (pid: number, ms: number) => void ended.push([pid, ms]),
      log: (l: string) => void logs.push(l),
    };
    return { dir, deps, ended, posted, logs };
  }

  it("quits Chrome, reads its tabs, closes the moved server with its journal", async () => {
    const { dir, deps, ended, posted } = setup("fixture");
    const r = await bringBack(4100, deps);
    expect(ended).toEqual([
      [55, 0],
      [777, 30_000],
    ]);
    expect(posted).toEqual([{ cmd: "close", keep: true, why: "brought back from Chrome" }]);
    const file = join(dir, "explore-4100.restore.json");
    expect(r).toEqual({
      site: "x",
      argv: ["explore", "x", "--live", "--port", "4100", "--restore", file],
      tabs: 3,
    });
    expect(readRestore(file)).toEqual({
      tabs: [
        "https://example.org/?q=1",
        "https://example.net/?a=1&b=%C3%A9",
        "https://example.com/last#frag",
      ],
      active: 1,
    });
    // read once
    expect(existsSync(file)).toBe(false);
  });

  it("falls back to the tabs at the move with no session file, or a bad one", async () => {
    for (const s of [undefined, Buffer.from("nope")]) {
      const { dir, deps, logs } = setup(s);
      await bringBack(4100, deps);
      const file = join(dir, "explore-4100.restore.json");
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
        tabs: ["https://moved.test/"],
        active: 0,
      });
      expect(logs.some((l) => l.includes("unread"))).toBe(!!s);
    }
  });

  it("refuses a port with no session, or one not in Chrome", async () => {
    const { dir, deps } = setup();
    await expect(bringBack(4200, deps)).rejects.toThrow(/no explore session on 4200/);
    writeFileSync(
      join(dir, "explore-4100.json"),
      JSON.stringify({ port: 4100, pid: 1, site: "x" }),
    );
    await expect(bringBack(4100, deps)).rejects.toThrow(/not in a Chrome window/);
  });
});

describe("readRestore", () => {
  it("opens no tabs from a bad file, and keeps active inside the list", () => {
    const dir = mkdtempSync(join(tmpdir(), "ab-restore-"));
    try {
      const f = join(dir, "r.json");
      writeFileSync(f, "{");
      expect(readRestore(f)).toEqual({ tabs: [], active: 0 });
      writeFileSync(f, JSON.stringify({ tabs: ["https://a.test/", 3], active: 5 }));
      expect(readRestore(f)).toEqual({ tabs: ["https://a.test/"], active: 0 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
