import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileSignInHolds, type Hold } from "../src/auth/sign-in-holds.js";

const hold = (error: string): Hold => ({ until: Date.now() + 60_000, error, case: "password" });

describe("the holds file", () => {
  afterEach(() => void vi.restoreAllMocks());
  const dirOf = () => mkdtempSync(join(tmpdir(), "holds-"));

  it("is written whole: a new file takes the old one's place", () => {
    const dir = dirOf();
    const file = join(dir, "holds.json");
    const holds = fileSignInHolds(file);
    holds.set("a", hold("refused"));
    const { ino } = statSync(file);
    holds.set("b", hold("refused"));
    expect(statSync(file).ino).not.toBe(ino);
    expect(readdirSync(dir)).toEqual(["holds.json"]);
    expect(fileSignInHolds(file).get("a")?.error).toBe("refused");
  });

  it("a file that does not parse is logged, and kept beside the new one", () => {
    const dir = dirOf();
    const file = join(dir, "holds.json");
    const cut = '{ "a": { "until": 17';
    writeFileSync(file, cut);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const holds = fileSignInHolds(file);
    expect(holds.get("a")).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(file));
    holds.set("b", hold("refused"));
    expect(holds.get("b")?.error).toBe("refused");
    const kept = readdirSync(dir).filter((f) => f !== "holds.json");
    expect(kept).toHaveLength(1);
    expect(readFileSync(join(dir, kept[0] as string), "utf8")).toBe(cut);
  });
});
