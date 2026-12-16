import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { launchArgs } from "../src/desktop/hands.js";
import { commandDocs, commandHelp, commandSchema } from "../src/explore/commands.js";
import { siteNotesFor } from "../src/explore/site-notes.js";

const SKILL = join(import.meta.dirname, "../.claude/skills/autobrowse");

describe("cmd help", () => {
  it("lists every command the schema takes, with its keys, and how frames are reached", () => {
    const rows = commandHelp().split("\n");
    for (const o of commandSchema.options) {
      const cmd = (o as unknown as { shape: { cmd: { value: string } } }).shape.cmd.value;
      expect(
        rows.some((r) => r.startsWith(`${cmd}:`) || r.startsWith(`${cmd} `)),
        cmd,
      ).toBe(true);
    }
    expect(rows.find((r) => r.startsWith("fill "))).toMatch(
      /^fill hints value goal\?: Set a field/,
    );
    expect(rows.find((r) => r.startsWith("hints:"))).toContain("frame");
    expect(rows.find((r) => r.startsWith("iframes:"))).toContain('frame "<chain>"');
  });

  it("gives every command its words and an example that parses, and every key its words", () => {
    for (const d of commandDocs()) {
      expect(d.description, d.cmd).not.toBe("");
      expect(commandSchema.safeParse(d.example).success, `${d.cmd} example`).toBe(true);
      for (const k of d.keys) expect(k.words, `${d.cmd}.${k.name}`).not.toBe("");
    }
    for (const line of commandHelp("hints").split("\n").slice(1))
      expect(line.trim().split(/\s{2,}/).length, line).toBe(3);
  });

  it("prints one command in full, and refuses a name it lacks", () => {
    const fill = commandHelp("fill");
    expect(fill).toMatch(/^fill: /);
    expect(fill).toMatch(/value +string +the text/);
    expect(fill).toContain('example: {"cmd":"fill"');
    expect(fill).toContain("in a batch: yes");
    expect(() => commandHelp("clik")).toThrow(/no command "clik"/);
  });

  it("knows every command the skill files name", () => {
    const known = new Set(commandDocs().map((d) => d.cmd as string));
    for (const f of readdirSync(SKILL).filter((x) => x.endsWith(".md")))
      for (const m of readFileSync(join(SKILL, f), "utf8").matchAll(/"cmd":\s*"(\w+)"/g))
        expect(known.has(m[1] as string), `${f}: ${m[1]}`).toBe(true);
  });
});

describe("site notes", () => {
  it("go to the site's hosts and subdomains, and to no other", () => {
    expect(siteNotesFor({ host: "accounts.google.com" }).map((n) => n.site)).toEqual(["google"]);
    expect(siteNotesFor({ host: "www.youtube.com" }).map((n) => n.site)).toEqual(["youtube"]);
    expect(siteNotesFor({ host: "example.com" })).toEqual([]);
    expect(siteNotesFor({ host: "" })).toEqual([]);
  });
});

describe("os launch", () => {
  it("a fresh Ghostty opens one window: its saved windows stay closed", () => {
    expect(launchArgs("Ghostty", true)).toEqual(["--window-save-state=never"]);
    expect(launchArgs("Ghostty", true, ["--window-save-state=always"])).toEqual([
      "--window-save-state=always",
    ]);
    expect(launchArgs("Ghostty", false)).toEqual([]);
    expect(launchArgs("Safari", true)).toEqual([]);
  });
});
