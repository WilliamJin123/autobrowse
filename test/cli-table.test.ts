import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { describe, expect, it } from "vitest";
import type { LocalBackend } from "../src/app/backend.js";
import { COMMAND_FILES, filesFor } from "../src/app/cli-table.js";
import { loadSettings } from "../src/app/config.js";

const local = Object.assign(
  async () => {
    throw new Error("registering a command must not open the backend");
  },
  { closeBrowsers: async () => {} },
) as unknown as LocalBackend;

const SRC = fileURLToPath(new URL("../src", import.meta.url));

/** Every source file `file` can load, `import()` included; types load nothing. */
function reached(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const code = codeOf(file);
  for (const m of code.matchAll(/(?:from\s+|import\(\s*|import\s+)"(\.[^"]+)"/g)) {
    const to = join(dirname(file), m[1] ?? "").replace(/\.js$/, ".ts");
    if (existsSync(to)) reached(to, seen);
  }
  return seen;
}
const codeOf = (file: string) =>
  readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^(?:import|export) type [^;]*;$/gm, "");

describe("the command table", () => {
  // A word missing here makes its command unknown; an extra one loads a file for nothing.
  it("names exactly the words each file registers", async () => {
    const settings = loadSettings({ RESTATE_INGRESS_URL: "http://localhost:8080" });
    for (const f of COMMAND_FILES) {
      const program = new Command("autobrowse");
      await f.add({ program, settings, local });
      const registered = program.commands.flatMap((c) => [c.name(), ...c.aliases()]);
      expect([...new Set(registered)].sort()).toEqual([...f.words].sort());
    }
  }, 60_000);

  // Such a file would find `SITE_LOGINS` without the owner's own sites, and say nothing.
  it("leaves the data logins unread only where nothing can read them", () => {
    const table = readFileSync(join(SRC, "app/cli-table.ts"), "utf8").split(/\n {2}\{\n/);
    const unread = table.filter((entry) => entry.includes("logins: false,"));
    expect(unread.length).toBe(COMMAND_FILES.filter((f) => f.logins === false).length);
    for (const entry of unread) {
      const from = [...entry.matchAll(/import\("(\.[^"]+)"\)/g)].map((m) => m[1] ?? "");
      expect(from, entry).not.toEqual([]);
      const readers = from
        .flatMap((s) => [...reached(join(SRC, "app", s).replace(/\.js$/, ".ts"))])
        .filter((p) => /\b(?:SITE_LOGINS|builtInLogin)\b/.test(codeOf(p)))
        .map((p) => relative(SRC, p));
      expect(
        readers.filter((p) => p !== "auth/sites.ts"),
        entry,
      ).toEqual([]);
    }
  });

  it("finds a command's files past --owner, and every file for help or an unknown word", () => {
    const words = (argv: string[]) => filesFor(argv).flatMap((f) => f.words);
    expect(words(["env", "list"])).toEqual(["env"]);
    expect(words(["--owner", "a", "env"])).toEqual(["env"]);
    expect(words(["--owner=a", "env"])).toEqual(["env"]);
    for (const argv of [[], ["--help"], ["help", "env"], ["nosuch"]])
      expect(filesFor(argv)).toBe(COMMAND_FILES);
  });
});
