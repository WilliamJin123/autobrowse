import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DISK_CACHE_BYTES, dropCaches, trimProfiles } from "../src/browser/profile-trim.js";

const big = Buffer.alloc(1.5 * DISK_CACHE_BYTES + 1);
const model = Buffer.alloc(200 * 1024, 7);
const crl = Buffer.alloc(200 * 1024, 9);

// each fixture writes 300 MB caches: every root goes after the file (WA-1765)
const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function profiles() {
  const root = mkdtempSync(join(tmpdir(), "trim-"));
  roots.push(root);
  const dir = join(root, "profiles");
  for (const p of ["a", "b", "open"]) {
    mkdirSync(join(dir, p, "Default", "Cache"), { recursive: true });
    mkdirSync(join(dir, p, "Default", "Code Cache"), { recursive: true });
    mkdirSync(join(dir, p, "WasmTtsEngine", "1.0"), { recursive: true });
    writeFileSync(join(dir, p, "Default", "Cookies"), "identity");
    writeFileSync(join(dir, p, "Default", "Code Cache", "js"), "small");
    writeFileSync(join(dir, p, "WasmTtsEngine", "1.0", "voice.bin"), model);
  }
  writeFileSync(join(dir, "a", "Default", "Cache", "data"), big);
  writeFileSync(join(dir, "open", "Default", "Cache", "data"), big);
  symlinkSync("OldHost-4242", join(dir, "open", "SingletonLock"));
  const old = new Date("2026-10-01T00:00:00Z");
  utimesSync(join(dir, "b", "WasmTtsEngine", "1.0", "voice.bin"), old, old);
  return { dir, ledgerFile: join(root, "cloned.tsv"), alive: (pid: number) => pid === 4242 };
}

describe("trimProfiles", () => {
  it("removes every cache, small ones too, in closed profiles only; identity stays", async () => {
    const p = profiles();
    const r = await trimProfiles({ profilesDir: p.dir, ledgerFile: p.ledgerFile, alive: p.alive });
    expect(r.profiles).toBe(3);
    expect(r.open).toEqual(["open"]);
    expect(r.removed.map((x) => x.path)).toEqual([
      join(p.dir, "a", "Default", "Cache"),
      join(p.dir, "a", "Default", "Code Cache"),
      join(p.dir, "b", "Default", "Code Cache"),
    ]);
    expect(() => statSync(join(p.dir, "b", "Default", "Code Cache"))).toThrow();
    expect(statSync(join(p.dir, "open", "Default", "Cache", "data")).size).toBe(big.length);
    expect(readFileSync(join(p.dir, "a", "Default", "Cookies"), "utf8")).toBe("identity");
  });

  it("dropCaches empties one closed profile and leaves a locked one", async () => {
    const p = profiles();
    expect(await dropCaches(join(p.dir, "a"), p.alive)).toBe(big.length + 5);
    expect(() => statSync(join(p.dir, "a", "Default", "Cache"))).toThrow();
    expect(readFileSync(join(p.dir, "a", "Default", "Cookies"), "utf8")).toBe("identity");
    expect(await dropCaches(join(p.dir, "open"), p.alive)).toBe(0);
    expect(statSync(join(p.dir, "open", "Default", "Cache", "data")).size).toBe(big.length);
  });

  it("dry removes nothing", async () => {
    const p = profiles();
    const r = await trimProfiles({
      profilesDir: p.dir,
      ledgerFile: p.ledgerFile,
      alive: p.alive,
      dry: true,
    });
    expect(r.freedBytes).toBe(big.length + 10);
    expect(statSync(join(p.dir, "a", "Default", "Cache", "data")).size).toBe(big.length);
  });

  it.runIf(process.platform === "darwin")(
    "clones equal component files across closed profiles, keeps each mtime, and a rerun clones nothing",
    async () => {
      const p = profiles();
      const o = { profilesDir: p.dir, ledgerFile: p.ledgerFile, alive: p.alive, clone: true };
      const voice = join(p.dir, "b", "WasmTtsEngine", "1.0", "voice.bin");
      const before = statSync(voice).mtimeMs;
      const r = await trimProfiles(o);
      expect(r.cloneError).toBeNull();
      expect(r.cloned).toBe(1);
      expect(readFileSync(voice).equals(model)).toBe(true);
      expect(Math.trunc(statSync(voice).mtimeMs)).toBe(Math.trunc(before));
      expect(readFileSync(p.ledgerFile, "utf8").trim().split("\n")).toHaveLength(2);
      const again = await trimProfiles(o);
      expect(again.cloned).toBe(0);
    },
  );

  it.runIf(process.platform === "darwin")(
    "clones the component lists too (CRL sets, safety lists, password dictionaries)",
    async () => {
      const p = profiles();
      for (const prof of ["a", "b"]) {
        mkdirSync(join(p.dir, prof, "CertificateRevocation", "10938"), { recursive: true });
        writeFileSync(join(p.dir, prof, "CertificateRevocation", "10938", "crl-set"), crl);
      }
      const r = await trimProfiles({
        profilesDir: p.dir,
        ledgerFile: p.ledgerFile,
        alive: p.alive,
        clone: true,
      });
      expect(r.cloneError).toBeNull();
      expect(r.cloned).toBe(2);
      expect(
        readFileSync(join(p.dir, "b", "CertificateRevocation", "10938", "crl-set")).equals(crl),
      ).toBe(true);
    },
  );
});
