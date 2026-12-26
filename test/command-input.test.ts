import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInThisContext } from "node:vm";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS, no types
import { parseCmd as fastParse } from "../bin/explore-cmd.mjs";
import { cmdWords, finishTask, readResult } from "../src/app/task.js";
import { parseCmd, readCommand, runnable } from "../src/explore/command-input.js";
import { commandDocs } from "../src/explore/commands.js";
import { profileField } from "../src/money/profile.js";
import { cmdFailure } from "../src/runs/success.js";

const read = (raw: Record<string, unknown>) => readCommand(raw, () => "read1");
const why = (raw: unknown): string => {
  try {
    readCommand(raw);
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("taken");
};

describe("readCommand: near misses become the command they meant", () => {
  it("leaves a right command alone, and never changes what it was given", () => {
    for (const d of commandDocs())
      expect(readCommand(d.example), d.cmd).toMatchObject({ cmd: d.cmd });
    const raw = { cmd: "click", ref: "e3" };
    read(raw);
    expect(raw).toEqual({ cmd: "click", ref: "e3" });
  });

  it.each([
    [{ label: "Email" }, { name: "Email" }],
    [
      { role: "button", "aria-label": "Close", exact: true },
      { role: "button", name: "Close" },
    ],
    [{ name: "Real", label: "Other" }, { name: "Real" }],
    [
      { ref: "[ref=e12]", nth: "1" },
      { ref: "e12", nth: 1 },
    ],
    ["e12", { ref: "e12" }],
  ])("hints %j", (hints, want) => {
    expect(read({ cmd: "click", hints })).toEqual({ cmd: "click", hints: want });
  });

  it("takes hints from `target` or the top level, but not a key the command owns", () => {
    expect(read({ cmd: "click", target: { css: "a" } })).toEqual({
      cmd: "click",
      hints: { css: "a" },
    });
    expect(read({ cmd: "click", text: "Next", nth: 1 })).toEqual({
      cmd: "click",
      hints: { text: "Next", nth: 1 },
    });
    expect(read({ cmd: "wait", text: "Saved" })).toEqual({ cmd: "wait", text: "Saved" });
    expect(read({ cmd: "type", text: "Hi" })).toEqual({ cmd: "type", text: "Hi" });
  });

  it.each([
    [
      { cmd: "fill", ref: "e1", text: 5 },
      { cmd: "fill", hints: { ref: "e1" }, value: "5" },
    ],
    [
      { cmd: "press", key: "Enter" },
      { cmd: "key", key: "Enter" },
    ],
    [
      { cmd: "upload", ref: "e1", file: "file:resume" },
      { cmd: "upload", hints: { ref: "e1" }, files: ["file:resume"] },
    ],
    [
      { cmd: "read", ref: "e1" },
      { cmd: "read", hints: { ref: "e1" }, as: "read1" },
    ],
    [
      { cmd: "read", ref: "e1", as: "order-number" },
      { cmd: "read", hints: { ref: "e1" }, as: "orderNumber" },
    ],
    [{ cmd: "read" }, { cmd: "text" }],
    [
      { cmd: "scroll", direction: "up", amount: 300 },
      { cmd: "scroll", dy: -300 },
    ],
    [
      { cmd: "scroll", ref: "e9" },
      { cmd: "scroll", hints: { ref: "e9" } },
    ],
    [
      { cmd: "code_eval", code: "1+1" },
      { cmd: "code_eval", js: "1+1" },
    ],
  ])("%j", (raw, want) => {
    expect(read(raw)).toEqual(want);
  });

  it("gives a script with `return` or `await` the function it needs", async () => {
    const run = (js: string) => runInThisContext(runnable(js));
    expect(run("1 + 1")).toBe(2);
    expect(run("const a = 2; return a * 2")).toBe(4);
    expect(await run("await Promise.resolve(3)")).toBe(3);
    expect(await run("const a = await Promise.resolve(3); return a")).toBe(3);
    expect(run("return 1 // why")).toBe(1);
    expect(runnable("if (")).toBe("if (");
  });
});

describe("readCommand: a refusal is one plain line with an example", () => {
  it("names the missing key, the unknown hint and the nearest command", () => {
    expect(why({ cmd: "fill", hints: { ref: "e1" } })).toMatch(
      /^fill: value is missing\. Example: autobrowse cmd '\{"cmd":"fill"/,
    );
    expect(why({ cmd: "click", hints: { colour: "red" } })).toMatch(/no hint "colour"; hints take/);
    expect(why({ cmd: "clik" })).toContain('did you mean "click"?');
    expect(why({ cmd: "zzzzzz" })).not.toContain("did you mean");
    expect(why({})).toContain('an object with "cmd"');
    for (const raw of [{ cmd: "fill" }, { cmd: "records" }, { cmd: "open", url: "x" }])
      expect(why(raw)).not.toContain("\n");
  });

  it("is never counted as a sign-in failure for a word in its example", () => {
    expect(cmdFailure(`batch[0] ${why({ cmd: "place", hints: { ref: "e1" } })}`)).toBe("other");
  });
});

describe("the words after `cmd`", () => {
  it("parses JSON or a bare name, the same in the fast path", () => {
    for (const f of [parseCmd, fastParse]) {
      expect(f("snapshot")).toEqual({ cmd: "snapshot" });
      expect(f('{"cmd":"url"}')).toEqual({ cmd: "url" });
      expect(() => f("{cmd:url}")).toThrow(/not JSON.*autobrowse cmd '\{"cmd":"snapshot"\}'/);
    }
  });

  it("reads finish as two words, one string or JSON", () => {
    const body = '{"status":"done","output":{"a":1}}';
    const forms: [string, string[]][] = [
      ["finish", [body]],
      [`finish ${body}`, []],
      [`finish '${body}'`, []],
      [`{"cmd":"finish","id":"x","status":"done","output":{"a":1}}`, []],
    ];
    for (const [first, rest] of forms) {
      const dir = mkdtempSync(join(tmpdir(), "finish-"));
      const w = cmdWords(first, rest);
      expect(w.verb).toBe("finish");
      finishTask({ AUTOBROWSE_TASK_DIR: dir }, w.rest.join(" "));
      expect(readResult(dir), first).toMatchObject({ status: "done", output: { a: 1 } });
    }
    expect(cmdWords('human "tap Approve"', [])).toEqual({ verb: "human", rest: ["tap Approve"] });
    expect(cmdWords('{"cmd":"url"}', [])).toEqual({ verb: '{"cmd":"url"}', rest: [] });
  });
});

describe("profile fields", () => {
  it("takes the other names of a postal code", () => {
    const p = { address: { postal: "A1A 1A1" } } as Parameters<typeof profileField>[0];
    for (const f of ["postal", "postalCode", "postcode", "zip"])
      expect(profileField(p, f), f).toBe("A1A 1A1");
  });
});

describe("readCommand: a misspelled key is refused, not dropped", () => {
  // Dropped, `press` with `hint` sent Enter into whatever had focus, and `kep` lost the journal.
  it.each([
    [{ cmd: "press", hint: { css: "#m" }, key: "Enter" }, 'no key "hint": did you mean "hints"'],
    [{ cmd: "type", hint: { ref: "e1" }, text: "Hi" }, 'no key "hint": did you mean "hints"'],
    [{ cmd: "close", kep: true }, 'no key "kep": did you mean "keep"'],
    [{ cmd: "screenshot", ifchanged: true }, 'no key "ifchanged": did you mean "ifChanged"'],
    [{ cmd: "text", limt: 100 }, 'no key "limt": did you mean "limit"'],
  ])("%j", (raw, said) => {
    expect(why(raw)).toContain(said);
  });

  it("still takes keys no schema names but callers send", () => {
    for (const raw of [
      { cmd: "key", key: "Escape", goal: "close the menu" },
      { cmd: "scroll", direction: "down", amount: 400, goal: "more rows" },
      { cmd: "open", url: "https://example.com/", goal: "start" },
      { cmd: "click", ref: "e1", why: "next step" },
    ])
      expect(read(raw)).toMatchObject({ cmd: raw.cmd });
  });
});
