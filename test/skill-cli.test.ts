/**
 * The skill files name real commands: every `autobrowse <command> … --flag` in
 * .claude/skills/autobrowse/*.md resolves in `--help --json --all` (12-03 backend sweep).
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { HelpNode } from "../src/skills-pack.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillDir = `${root}.claude/skills/autobrowse/`;
/** Commander adds these to every command. */
const ALWAYS = ["--help"];

/** Code spans and fenced lines: where a skill writes a command to run. */
function codeOf(md: string): string[] {
  const out: string[] = [];
  let fence = false;
  for (const line of md.split("\n")) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) out.push(line);
    else for (const m of line.matchAll(/`([^`\n]+)`/g)) out.push(m[1] as string);
  }
  return out;
}

/** Each `autobrowse …` call in a code line, cut at a shell separator. */
function callsIn(code: string): string[][] {
  const out: string[][] = [];
  for (const m of code.matchAll(/(?:^|[\s(])autobrowse\s+([^|;&>`)]+)/g))
    out.push(((m[1] as string).split(/\s#/)[0] as string).trim().split(/\s+/));
  return out;
}

/** What is wrong with one call: an unknown command or flag; null when it resolves. */
function checkCall(tree: HelpNode, words: string[]): string | null {
  let at = tree;
  const flags = new Set([...ALWAYS, ...(tree.flags ?? [])]);
  let i = 0;
  // the command path: words that name a subcommand
  for (; i < words.length; i++) {
    const w = words[i] as string;
    if (w.startsWith("-")) break;
    const sub = at.commands.find((c) => c.name === w);
    if (!sub) break;
    at = sub;
    for (const f of sub.flags ?? []) flags.add(f);
  }
  if (at === tree) return /^[a-z][a-z-]*$/.test(words[0] ?? "") ? `no command "${words[0]}"` : null;
  if (at.commands.length && i < words.length && /^[a-z][a-z-]*$/.test(words[i] as string))
    return `no command "${words[i]}" under "${at.name}"`;
  for (const w of words.slice(i)) {
    const f = /^(--[a-z][a-z0-9-]*)/.exec(w)?.[1];
    if (f && !flags.has(f)) return `no flag ${f} on "${at.name}"`;
  }
  return null;
}

describe("skill files against the CLI", () => {
  const tiny: HelpNode = {
    name: "autobrowse",
    summary: "",
    flags: ["--owner"],
    commands: [
      { name: "maps", summary: "", flags: ["--pages"], commands: [] },
      {
        name: "creds",
        summary: "",
        flags: [],
        commands: [{ name: "list", summary: "", flags: ["--json"], commands: [] }],
      },
    ],
  };
  it("names an unknown command, subcommand or flag; a placeholder or comment passes", () => {
    expect(checkCall(tiny, ["mapz", "x"])).toBe('no command "mapz"');
    expect(checkCall(tiny, ["creds", "lst"])).toBe('no command "lst" under "creds"');
    expect(checkCall(tiny, ["creds", "list", "--jsn"])).toBe('no flag --jsn on "list"');
    expect(checkCall(tiny, ["maps", "<query>", "--pages", "2", "--owner", "w"])).toBeNull();
    expect(callsIn("autobrowse maps x --pages 2 # → wren --format y | jq")).toEqual([
      ["maps", "x", "--pages", "2"],
    ]);
  });

  it("every autobrowse command and flag a skill names exists", () => {
    const tree = JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--disable-warning=ExperimentalWarning",
          "--import",
          `${root}bin/ts-loader.mjs`,
          `${root}src/app/cli.ts`,
          "--help",
          "--json",
          "--all",
        ],
        { encoding: "utf8", cwd: root, stdio: ["ignore", "pipe", "ignore"] },
      ),
    ) as HelpNode;
    const bad: string[] = [];
    for (const f of readdirSync(skillDir).filter((n) => n.endsWith(".md")))
      for (const code of codeOf(readFileSync(skillDir + f, "utf8")))
        for (const words of callsIn(code)) {
          const why = checkCall(tree, words);
          if (why) bad.push(`${f}: autobrowse ${words.join(" ")} → ${why}`);
        }
    expect(bad).toEqual([]);
  }, 60_000);
});
