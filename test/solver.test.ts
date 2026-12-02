import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CookieJar, solverAt } from "../src/reach/solver.js";

const dir = mkdtempSync(join(tmpdir(), "solver-"));
/** A stand-in solver binary: a shell script. */
const fake = (name: string, body: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\ncat >/dev/null\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};
const ask = { url: "https://acme.test/", html: "<script>go()</script>" };

describe("solverAt", () => {
  it("no binary: no solver, so the ladder steps over solve", () => {
    expect(solverAt(join(dir, "missing"))).toBeNull();
  });

  it("reads the navigation the solver prints", async () => {
    const solve = solverAt(
      fake(
        "ok",
        `echo '{"method":"POST","url":"https://acme.test/check","body":"a=1","type":"application/x-www-form-urlencoded","cookie":"k=v"}'`,
      ),
    );
    expect(await solve?.(ask)).toEqual({
      method: "POST",
      url: "https://acme.test/check",
      body: "a=1",
      type: "application/x-www-form-urlencoded",
      cookie: "k=v",
    });
  });

  it("no navigation, junk or a wrong shape is null", async () => {
    expect(await solverAt(fake("none", "echo '{}'"))?.(ask)).toBeNull();
    expect(await solverAt(fake("junk", "echo 'not json'"))?.(ask)).toBeNull();
    expect(await solverAt(fake("shape", `echo '{"method":1,"url":"x"}'`))?.(ask)).toBeNull();
  });

  it("kills a solver that never ends", async () => {
    const t0 = Date.now();
    expect(await solverAt(fake("hang", "sleep 30"), 300)?.(ask)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(5_000);
  });
});

describe("CookieJar", () => {
  it("keeps Set-Cookie lines and document.cookie pairs by host, last value wins", () => {
    const jar = new CookieJar();
    jar.setCookie("sid=1; Path=/; HttpOnly", "https://acme.test/a");
    jar.setPairs("ok=42; sid=2", "https://acme.test/b");
    expect(jar.getCookieString("https://acme.test/c")).toBe("sid=2; ok=42");
    expect(jar.getCookieString("https://other.test/")).toBe("");
  });
});
