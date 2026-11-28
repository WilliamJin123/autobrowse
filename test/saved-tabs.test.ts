import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseSessionFile, readSavedTabs, sessionFileOf } from "../src/browser/saved-tabs.js";

// written by Chrome for Testing 158: tab 1 went to example.org/third and back; a closed tab;
// the second tab in front
const REAL = readFileSync(join(import.meta.dirname, "fixtures", "chrome-session.snss"));

/** A session file of these commands: [id, payload]. */
const snss = (cmds: Array<[number, Buffer]>, version = 3) => {
  const head = Buffer.alloc(8);
  head.write("SNSS", 0, "latin1");
  head.writeInt32LE(version, 4);
  const parts = cmds.map(([id, p]) => {
    const h = Buffer.alloc(3);
    h.writeUInt16LE(p.length + 1, 0);
    h.writeUInt8(id, 2);
    return Buffer.concat([h, p]);
  });
  return Buffer.concat([head, ...parts]);
};
const ints = (...n: number[]) => {
  const b = Buffer.alloc(n.length * 4);
  n.forEach((v, i) => {
    b.writeInt32LE(v, i * 4);
  });
  return b;
};
const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const nav = (tab: number, index: number, url: string, title = "") => {
  const u = Buffer.from(url, "utf8");
  const t = Buffer.from(title, "utf16le");
  const body = Buffer.concat([ints(tab, index, u.length), pad(u), ints(title.length), pad(t)]);
  return Buffer.concat([ints(body.length), body]);
};
const tabIn = (win: number, tab: number, index: number): Array<[number, Buffer]> => [
  [0, ints(win, tab)],
  [2, ints(tab, index)],
];

describe("saved tabs", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("reads a file Chrome wrote: current entries, closed tab gone, front tab", () => {
    const r = parseSessionFile(REAL);
    expect(r.tabs.map((t) => t.url)).toEqual([
      "https://example.org/?q=1",
      "https://example.net/?a=1&b=%C3%A9",
      "https://example.com/last#frag",
    ]);
    expect(r.active).toBe(1);
    expect(r.tabs[0]?.title).toBe("Example Domain");
  });

  it("refuses an encrypted or foreign file", () => {
    expect(() => parseSessionFile(snss([], 2))).toThrow(/version 2/);
    expect(() => parseSessionFile(Buffer.from("nope"))).toThrow(/not a Chrome session/);
  });

  it("orders by tab index, takes the selected entry, keeps titles", () => {
    const r = parseSessionFile(
      snss([
        [9, ints(1, 0)],
        ...tabIn(1, 10, 1),
        ...tabIn(1, 11, 0),
        [6, nav(10, 0, "https://a.test/", "A é")],
        [6, nav(10, 1, "https://a.test/2")],
        [7, ints(10, 0)],
        [6, nav(11, 0, "https://b.test/")],
        [8, ints(1, 1)],
      ]),
    );
    expect(r.tabs).toEqual([
      { url: "https://b.test/", title: "" },
      { url: "https://a.test/", title: "A é" },
    ]);
    expect(r.active).toBe(1);
  });

  it("prunes history and drops closed tabs and windows", () => {
    const r = parseSessionFile(
      snss([
        ...tabIn(1, 10, 0),
        ...tabIn(1, 11, 1),
        ...tabIn(2, 12, 0),
        [6, nav(10, 0, "https://a.test/0")],
        [6, nav(10, 1, "https://a.test/1")],
        [6, nav(10, 2, "https://a.test/2")],
        [7, ints(10, 2)],
        [24, ints(10, 0, 1)], // first entry pruned: index 2 → 1
        [6, nav(11, 0, "https://b.test/")],
        [16, ints(11, 0, 0)],
        [6, nav(12, 0, "https://c.test/")],
        [17, ints(2, 0, 0)],
      ]),
    );
    expect(r.tabs.map((t) => t.url)).toEqual(["https://a.test/2"]);
  });

  it("takes the active window, skips devtools and app windows", () => {
    const cmds: Array<[number, Buffer]> = [
      [9, ints(1, 0)],
      [9, ints(2, 0)],
      [9, ints(3, 3)],
      ...tabIn(1, 10, 0),
      ...tabIn(2, 20, 0),
      ...tabIn(3, 30, 0),
      [6, nav(10, 0, "https://one.test/")],
      [6, nav(20, 0, "https://two.test/")],
      [6, nav(30, 0, "devtools://devtools/")],
    ];
    expect(parseSessionFile(snss([...cmds, [20, ints(2)]])).tabs[0]?.url).toBe("https://two.test/");
    expect(parseSessionFile(snss([...cmds, [20, ints(3)]])).tabs[0]?.url).toBe("https://one.test/");
  });

  it("stops at a torn last command", () => {
    const whole = snss([...tabIn(1, 10, 0), [6, nav(10, 0, "https://a.test/")]]);
    const torn = Buffer.concat([whole, Buffer.from([40, 0, 6, 1, 2])]);
    expect(parseSessionFile(torn).tabs.map((t) => t.url)).toEqual(["https://a.test/"]);
  });

  it("reads the profile's newest session file", () => {
    const dir = mkdtempSync(join(tmpdir(), "ab-saved-"));
    dirs.push(dir);
    expect(readSavedTabs(dir)).toBeNull();
    const s = join(dir, "Default", "Sessions");
    mkdirSync(s, { recursive: true });
    writeFileSync(
      join(s, "Session_1"),
      snss([...tabIn(1, 1, 0), [6, nav(1, 0, "https://old.test/")]]),
    );
    writeFileSync(join(s, "Session_2"), REAL);
    writeFileSync(join(s, "Tabs_3"), "x");
    utimesSync(join(s, "Session_1"), new Date(1000), new Date(1000));
    expect(sessionFileOf(dir)).toBe(join(s, "Session_2"));
    expect(readSavedTabs(dir)?.tabs).toHaveLength(3);
  });
});
