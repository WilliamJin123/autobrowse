import { describe, expect, it } from "vitest";
import { readScript } from "../src/browser/script.js";
import { render } from "../src/compiler/render.js";
import { IRREVERSIBLE_CLICK, structure } from "../src/compiler/structure.js";
import {
  isEmpty,
  keepScript,
  pickReads,
  scriptDoes,
  scriptSends,
} from "../src/recorder/scripts.js";
import type { Action, Recording, ScriptDoes } from "../src/recorder/types.js";
import type { RunRow, RunSummary } from "../src/runs/log.js";
import { walkFromRuns } from "../src/walks/build.js";

const ORDERS = "https://shop.test/orders";
let t = 0;
const script = (
  js: string,
  o: { does?: ScriptDoes; as?: string; goal?: string; empty?: boolean; masked?: true } = {},
): Action => ({
  kind: "code_eval",
  t: t++,
  url: ORDERS,
  target: null,
  js,
  does: o.does ?? scriptDoes(js),
  got: { chars: o.empty ? 0 : 9, empty: !!o.empty },
  ...(o.as ? { as: o.as } : {}),
  ...(o.goal ? { goal: o.goal } : {}),
  ...(o.masked ? { masked: o.masked } : {}),
});
const click = (name: string): Action => ({
  kind: "click",
  t: t++,
  url: ORDERS,
  target: { tag: "button", role: "button", name },
});
const open = (url = ORDERS): Action => ({ kind: "navigate", t: t++, url });

describe("scriptDoes", () => {
  it("tells a script that acts, one that sets, one that looks", () => {
    const cases: [string, ScriptDoes][] = [
      ["document.querySelector('#go').click()", "acts"],
      ["fetch('/api/x', { method: 'POST', body })", "acts"],
      ["navigator.sendBeacon('/x')", "acts"],
      ["el => { el.value = 'x'; el.dispatchEvent(new Event('input')) }", "sets"],
      ["monaco.editor.getModels()[0].setValue('a')", "sets"],
      ["document.body.style.background = 'black'", "sets"],
      ["window.scrollTo(0, 900)", "sets"],
      ["location.href = '/next'", "sets"],
      ["document.title", "reads"],
      ["[...document.querySelectorAll('input')].filter(i => i.value === 'x').length", "reads"],
      ["Object.assign({}, { href: location.href })", "reads"],
      ["fetch('/api/orders').then(r => r.json())", "reads"],
      ["[...a].map(x => x.href)", "reads"],
    ];
    for (const [js, does] of cases) expect(scriptDoes(js), js).toBe(does);
  });
});

describe("scriptSends", () => {
  const final = (w: string) => IRREVERSIBLE_CLICK.test(w);

  it("gates a submit, a write, a final click and one that names nothing", () => {
    for (const js of [
      "document.forms[0].requestSubmit()",
      "fetch('/api/orders', { method: 'POST' })",
      "document.querySelector('#publish-btn').click()",
      "document.querySelector('.box button[type=submit]').click()",
      "document.querySelectorAll('button')[3].click()",
      "[...document.querySelectorAll('button')].find(b => /^Send$/.test(b.textContent)).click()",
    ])
      expect(scriptSends(js, null, final), js).toBe(true);
  });

  it("leaves a click that names a harmless control, a set and a read", () => {
    for (const js of [
      "document.querySelector('.next-page').click()",
      "[...document.querySelectorAll('button')].find(b => b.textContent === 'Next').click()",
      "document.querySelector('#send').value = 'x'",
      "document.querySelector('#send').textContent",
    ])
      expect(scriptSends(js, null, final), js).toBe(false);
    const on = (name: string) => ({ tag: "button", role: "button", name });
    expect(scriptSends("el => el.click()", on("My Computer"), final)).toBe(false);
    expect(scriptSends("el => el.click()", on("Publish"), final)).toBe(true);
  });
});

describe("keepScript", () => {
  it("masks a script with a secret, not one with a long class name", () => {
    const long = "document.querySelector('.a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2')";
    expect(keepScript(long, () => false)).toEqual({ js: long });
    expect(keepScript("x.value = 'hunter22'", (s) => s.includes("hunter22"))).toEqual({
      js: "(it held a stored secret)",
      masked: true,
    });
    const bank = keepScript("set({ bank: 1, account_number: '1234567' })", () => false);
    expect(bank.masked).toBe(true);
    expect(bank.js).not.toContain("1234567");
  });

  it("knows an empty answer", () => {
    for (const v of [null, undefined, "", " ", "[]", [], {}]) expect(isEmpty(v)).toBe(true);
    for (const v of [0, false, "a", [0], { a: 1 }]) expect(isEmpty(v)).toBe(false);
  });
});

describe("pickReads", () => {
  it("returns what a run named, and guesses nothing then", () => {
    const total = script("total()", { as: "total" });
    const look = script("document.title");
    const p = pickReads([open(), look, total, look]);
    expect([...p.outputs.values()]).toEqual(["total"]);
    expect(p.dropped.has(look)).toBe(true);
    expect(p.notes).toEqual([]);
  });

  it("with no output named, takes the scripts that ended a page's visit", () => {
    const looking = script("findButton()");
    const rows = script("rows()", { goal: "Read the order rows" });
    const last = script("details()");
    const p = pickReads([open(), looking, click("Next"), rows, open("https://shop.test/2"), last]);
    expect([...p.outputs]).toEqual([
      [rows, "readTheOrderRows"],
      [last, "script"],
    ]);
    expect(p.dropped.has(looking)).toBe(true);
    expect(p.notes).toHaveLength(2);
  });

  it("says when no answer could be taken for the output", () => {
    const p = pickReads([open(), script("findButton()"), click("Next")]);
    expect(p.outputs.size).toBe(0);
    expect(p.notes).toEqual([expect.stringContaining("not returned")]);
  });

  it("keeps the last of a poll, and no empty answer", () => {
    const first = script("n()", { empty: true });
    const second = script("n()");
    expect([...pickReads([open(), first, second]).outputs.keys()]).toEqual([second]);
  });
});

const look = { url: "shop.test/orders", landmarks: ["heading Orders", "button next", "link home"] };
const summary: RunSummary = {
  run: "20261226-120000-abcd",
  site: "shop",
  driver: "console",
  goal: "read orders",
  outcome: "achieved",
  summary: null,
  startedAt: "2026-12-26T12:00:00Z",
  endedAt: "2026-12-26T12:01:00Z",
  cmds: 0,
  acts: 0,
  tokens: 0,
  full: 0,
};
const at = (i: number) => new Date(Date.UTC(2026, 11, 26, 12, 0, i * 5)).toISOString();
const rowsOf = (acts: Action[]): RunRow[] => [
  ...acts.map(
    (act, i): RunRow => ({
      kind: "act",
      at: at(i),
      act,
      look: act.kind === "navigate" ? null : look,
    }),
  ),
  { kind: "end", at: at(acts.length), outcome: "achieved", summary: null, look },
];
const build = (acts: Action[], extra: RunRow[] = []) =>
  walkFromRuns([{ summary, rows: [...extra, ...rowsOf(acts)] }], { site: "shop", name: "orders" });

describe("a walk from a run with scripts", () => {
  it("replays the ones that acted or set, returns the named read, drops the looks", () => {
    const b = build([
      open(),
      script("document.title"),
      script("editor.setValue('hi')"),
      script("document.querySelector('#send').click()"),
      script("rows()", { as: "orders" }),
    ]);
    expect(b.spec.screens.flatMap((s) => s.ops)).toEqual([
      expect.objectContaining({
        kind: "code_eval",
        js: "editor.setValue('hi')",
        irreversible: false,
      }),
      expect.objectContaining({ kind: "code_eval", irreversible: true }),
      expect.objectContaining({ kind: "code_eval", js: "rows()", as: "orders" }),
    ]);
    expect(b.spec.irreversible).toBe(true);
    expect(b.notes).toEqual([expect.stringContaining("same text on each run")]);
  });

  it("asks a person for a script that held a secret, and says what an old run lacks", () => {
    const b = build([open(), script("(it held a stored secret)", { does: "sets", masked: true })]);
    expect(b.spec.screens.flatMap((s) => s.ops)).toEqual([
      expect.objectContaining({ kind: "human" }),
    ]);
    const cmd = { kind: "cmd", at: at(0), cmd: "code_eval", ok: true } as unknown as RunRow;
    expect(build([open(), click("Next")], [cmd]).notes).toEqual([
      expect.stringContaining("before scripts were kept: 1 ran"),
    ]);
  });
});

describe("compiled code from a recording with scripts", () => {
  it("runs the acts, returns the read, gates the step that sends", () => {
    const rec: Recording = {
      name: "orders",
      site: "shop",
      startedAt: at(0),
      finishedAt: at(9),
      actions: [
        open(),
        script("document.title"),
        script("document.querySelector('#send').click()"),
        script("rows()", { as: "orders" }),
      ],
      trace: null,
      terminal: null,
      commands: [],
    };
    const outline = structure(rec);
    expect(outline.steps).toHaveLength(1);
    expect(outline.steps[0]?.irreversible).toBe(true);
    const src = render(outline).files["index.ts"] ?? "";
    expect(src).toContain("out.orders = await readScript(fp, { js: `rows()` });");
    expect(src).toContain("kind: \"script\", js: `document.querySelector('#send').click()`");
    expect(src).toMatch(/import \{[^}]*\breadScript\b/);
    expect(src).not.toContain("document.title");
  });
});

describe("readScript", () => {
  const page = (answers: unknown[]) => {
    const ran: string[] = [];
    const evaluate = async (js: string) => {
      ran.push(js);
      const v = answers.length > 1 ? answers.shift() : answers[0];
      if (v instanceof Error) throw v;
      return v;
    };
    return { ran, page: { evaluate } as never };
  };

  it("waits for a page that has no answer yet", async () => {
    const p = page([new Error("null"), [], ["a"]]);
    expect(await readScript(p, { js: "rows()" })).toEqual(["a"]);
    expect(p.ran).toHaveLength(3);
  });

  it("runs a script that acts or asks a server once, and calls a function", async () => {
    const acts = page([null]);
    await readScript(acts, { js: "b.click()" });
    expect(acts.ran).toEqual(["b.click()"]);
    const asks = page([[]]);
    await readScript(asks, { js: "async () => (await fetch('/a')).json();" });
    expect(asks.ran).toEqual(["(async () => (await fetch('/a')).json())()"]);
  });

  it("gives the empty answer once the time is up", async () => {
    expect(await readScript(page([""]), { js: "x()" }, 10)).toBe("");
  });
});
