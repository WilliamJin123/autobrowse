import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalBackend } from "../src/app/backend.js";
import { registerSiteCommands } from "../src/app/cli-site.js";
import { httpClient } from "../src/clients/http.js";
import { memorySink } from "../src/deps/sink.js";
import { memoryCaps } from "../src/sites/caps.js";
import { linkedin, siteFacade, x } from "../src/sites/index.js";
import { fileLimits } from "../src/sites/limits.js";
import { fakeBrowser, fakeFetch } from "./fakes.js";

let dir = "";
const said: string[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "site-cli-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((l) => void said.push(String(l)));
});
afterEach(() => {
  vi.restoreAllMocks();
  said.length = 0;
  rmSync(dir, { recursive: true, force: true });
});

const run = async (...argv: string[]) => {
  const sites = siteFacade([linkedin, x], {
    http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
    env: () => undefined,
    sink: memorySink(),
    runner: fakeBrowser([]),
    flow: () => null,
    caps: memoryCaps(),
    limits: fileLimits(join(dir, "limits.json")),
    accountOf: async (_site, name) => ({ "linkedin@wren": "w@x.com" })[name] ?? null,
  });
  const program = new Command().exitOverride();
  registerSiteCommands(program, (async () => ({ backend: { sites } })) as unknown as LocalBackend);
  await program.parseAsync(argv, { from: "user" });
};
const saved = () => JSON.parse(readFileSync(join(dir, "limits.json"), "utf8"));

describe("site caps", () => {
  it("refuses a day that is no date and a site there is not", async () => {
    for (const day of ["yesterday", "2026-02-30", "2026-9-1"])
      await expect(run("site", "caps", "--day", day)).rejects.toThrow(/YYYY-MM-DD/i);
    await expect(run("site", "caps", "linkedn")).rejects.toThrow(/did you mean "linkedin"/);
    await run("site", "caps", "linkedin", "--day", "2026-02-28");
  });
});

describe("limits set", () => {
  it("refuses a site there is not", async () => {
    await expect(run("limits", "set", "linkedn", "profile", "5")).rejects.toThrow(
      /did you mean "linkedin"/,
    );
    await expect(run("limits", "linkedn")).rejects.toThrow(/did you mean "linkedin"/);
  });

  it("saves an unknown account or cap name with one warning line; a known one in silence", async () => {
    await run("limits", "set", "linkedin", "profile", "5", "--account", "linkedin@wren");
    expect(said).toEqual([]);
    await run("limits", "set", "linkedin", "profle", "6", "--account", "linkedin@wrn");
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/linkedin@wrn/);
    expect(said[0]).toMatch(/did you mean "profile"/);
    expect(saved().linkedin.accounts).toEqual({
      "linkedin@wren": { profile: 5 },
      "linkedin@wrn": { profle: 6 },
    });
    await run("limits", "set", "linkedin", "zzz", "7");
    expect(said).toHaveLength(2);
    expect(saved().linkedin.caps).toEqual({ zzz: 7 });
  });
});
