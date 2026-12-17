import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { launchArgs } from "../src/desktop/hands.js";
import { commandDocs, commandHelp, commandSchema } from "../src/explore/commands.js";
import { siteNotesFor } from "../src/explore/site-notes.js";

const SKILL = join(import.meta.dirname, "../.claude/skills/autobrowse");

describe("cmd help", () => {
  it("lists every command the schema takes, with its keys, and how frames are reached", () => {
    const rows = commandHelp().split("\n");
    expect(commandDocs()).toHaveLength(commandSchema.options.length);
    for (const { cmd } of commandDocs()) {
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

  it("a command renamed still takes its old name, and answers the new one", () => {
    expect(commandSchema.parse({ cmd: "eval", js: "1" })).toEqual({ cmd: "code_eval", js: "1" });
    expect(commandDocs().map((d) => d.cmd)).not.toContain("eval");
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
    // old names too: a saved flow may still send one
    const known = new Set(
      commandSchema.options.flatMap((o) => [
        ...(((o as unknown as z.ZodObject).shape.cmd as z.ZodType)._zod.values ?? []),
      ]),
    );
    for (const f of readdirSync(SKILL).filter((x) => x.endsWith(".md")))
      for (const m of readFileSync(join(SKILL, f), "utf8").matchAll(/"cmd":\s*"(\w+)"/g))
        expect(known.has(m[1]), `${f}: ${m[1]}`).toBe(true);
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
