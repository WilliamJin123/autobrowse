/** A mark that guards a send is on the disk before the act: a power cut must not lose it. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What reached the disk, in order: a file with its flush, the rename or link, the folder's sync. */
const seen = vi.hoisted(() => [] as string[]);
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    writeFileSync: ((path, data, o) => {
      seen.push(typeof o === "object" && o?.flush ? "flushed file" : "file");
      fs.writeFileSync(path, data, o);
    }) as typeof fs.writeFileSync,
    renameSync: ((from, to) => {
      seen.push("named");
      fs.renameSync(from, to);
    }) as typeof fs.renameSync,
    linkSync: ((from, to) => {
      seen.push("named");
      fs.linkSync(from, to);
    }) as typeof fs.linkSync,
    fsyncSync: ((fd) => {
      if (fs.fstatSync(fd).isDirectory()) seen.push("folder");
      fs.fsyncSync(fd);
    }) as typeof fs.fsyncSync,
  };
});
const { fileDoneActs } = await import("../src/browser/attempt.js");
const { fileSendJournal } = await import("../src/sites/send-journal.js");

const WHOLE = ["flushed file", "named", "folder"];

describe("on the disk before the act", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autobrowse-disk-"));
    seen.length = 0;
  });

  it("a send record: its start and its submit", () => {
    const j = fileSendJournal(dir);
    j.start({ key: "k", site: "s", method: "POST", path: "/p", account: null, input: {} });
    expect(seen).toEqual(WHOLE);
    seen.length = 0;
    j.submitted("k");
    expect(seen.slice(-3)).toEqual(WHOLE);
  });

  it("a done-acts mark", () => {
    fileDoneActs(dir).begin("inv", "post it");
    expect(seen).toEqual(WHOLE);
  });
});
