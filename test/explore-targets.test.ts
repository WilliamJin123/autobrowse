import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { snapshotPage } from "../src/browser/repair.js";
import { refusedFields } from "../src/explore/act-outcome.js";
import { commandSchema } from "../src/explore/commands.js";
import { checkFill, checkSelect } from "../src/explore/control-kind.js";
import { AmbiguousTarget, oneTarget } from "../src/explore/target-matches.js";
import { redactRow } from "../src/recorder/redact.js";
import { cmdFailure, missCause } from "../src/runs/success.js";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});
afterAll(() => browser.close());

const ROWS = `<table>
  <tr><td>Alice</td><td><button onclick="window.hit='A'">Edit</button></td></tr>
  <tr><td>Bob</td><td><button onclick="window.hit='B'">Edit</button></td></tr>
</table>`;

describe("oneTarget (WA-1468 Q1)", () => {
  it("acts on nothing when plain hints match two visible controls, and shows each", async () => {
    await page.setContent(ROWS);
    const err = await oneTarget(page, { role: "button", name: "Edit" }).catch((e) => e);
    expect(err).toBeInstanceOf(AmbiguousTarget);
    const a = err as AmbiguousTarget;
    expect(a.message).toMatch(/^ambiguous: .* matches 2 visible elements; nothing was done$/);
    expect(a.visible).toBe(2);
    expect(a.matches.map((m) => [m.nth, m.row])).toEqual([
      [0, "Alice Edit"],
      [1, "Bob Edit"],
    ]);
    expect(a.matches[1]?.aria).toBe('button "Edit"');
    expect(a.matches[1]?.html).toContain("window.hit='B'");
    expect(a.matches[1]?.ref).toMatch(/^(f\d+)?e\d+$/);
    // the ref names that one control
    await page.locator(`aria-ref=${a.matches[1]?.ref}`).click();
    expect(await page.evaluate(() => (window as unknown as { hit: string }).hit)).toBe("B");
  });

  it("passes nth, one match, and no match through unchanged", async () => {
    await page.setContent(ROWS);
    const nth = { role: "button", name: "Edit", nth: 1 };
    expect(await oneTarget(page, nth)).toEqual(nth);
    expect(await oneTarget(page, { text: "Alice" })).toEqual({ text: "Alice" });
    expect(await oneTarget(page, { text: "Nobody" })).toEqual({ text: "Nobody" });
  });

  it("picks the one visible match among hidden ones", async () => {
    await page.setContent(
      `<button style="display:none">Edit</button><button>Edit</button><button style="visibility:hidden">Edit</button>`,
    );
    expect(await oneTarget(page, { role: "button", name: "Edit" })).toEqual({
      role: "button",
      name: "Edit",
    });
    await page.setContent(`<p style="display:none">Edit</p><p>Edit</p>`);
    expect(await oneTarget(page, { text: "Edit" })).toEqual({ text: "Edit", nth: 1 });
  });
});

describe("control checks (Q4)", () => {
  it("lists a select's options and refuses a select on a text box", async () => {
    await page.setContent(
      `<label>Plan <select><option>Free</option><option value="p">Pro</option></select></label><label>Note <input></label>`,
    );
    const sel = page.getByRole("combobox", { name: "Plan" });
    await expect(checkSelect(sel, "Enterprise", 1_000)).rejects.toThrow(
      'select: no option "Enterprise" here; options: "Free", "Pro"',
    );
    await expect(checkSelect(sel, "Pro", 1_000)).resolves.toBeUndefined();
    await expect(checkSelect(sel, "p", 1_000)).resolves.toBeUndefined();
    await expect(
      checkSelect(page.getByRole("textbox", { name: "Note" }), "Pro", 1_000),
    ).rejects.toThrow("this is an input type=text, not a select or a list; use fill");
    await expect(checkFill(sel, "Pro", 1_000)).rejects.toThrow("fill: this is a select");
  });

  it("holds a date input to its one format", async () => {
    await page.setContent(`<label>Due <input type=date></label>`);
    const due = page.getByLabel("Due");
    await expect(checkFill(due, "12/25/2026", 1_000)).rejects.toThrow(
      'an input type=date takes YYYY-MM-DD; got "12/25/2026"',
    );
    await expect(checkFill(due, "2026-12-25", 1_000)).resolves.toBeUndefined();
    await expect(checkFill(due, "", 1_000)).resolves.toBeUndefined();
  });
});

describe("refusedFields (Q3)", () => {
  it("names the fields a submit was refused on", async () => {
    await page.setContent(
      `<form onsubmit="event.preventDefault()"><label>Email <input required></label><input name=age type=number min=1 value=0><button>Save</button></form><button id=out>Out</button>`,
    );
    const refused = await refusedFields(page.getByRole("button", { name: "Save" }));
    expect(refused.map((r) => r.field)).toEqual(["Email", "age"]);
    expect(refused[0]?.message).not.toBe("");
    expect(await refusedFields(page.locator("#out"))).toEqual([]);
  });
});

describe("snapshot rows (Q2)", () => {
  it("adds the row to repeated controls, the label and options to fields, a dialog's text", async () => {
    await page.setContent(`${ROWS}
      <label>Plan <select><option>Free</option><option selected>Pro</option></select></label>
      <label>Due <input type=date value="2026-12-01"></label>
      <dialog open><h2>Confirm plan</h2><p>Charged $40 today.</p><button>Pay</button></dialog>`);
    const rows = (await snapshotPage(page)).split("\n");
    expect(rows).toContain("button text=Edit in=Alice Edit");
    expect(rows).toContain("button text=Edit in=Bob Edit");
    expect(rows).toContain("select label=Plan options=Free|Pro [value=Pro]");
    expect(rows).toContain("input type=date label=Due [value=2026-12-01]");
    expect(rows).toContain("dialog text=Confirm plan Charged $40 today.");
  });

  it("puts the row before the state tokens, even when the text holds a bracket", async () => {
    await page.setContent(
      `<div>One <button disabled>Go [x]</button></div><div>Two <button disabled>Go [x]</button></div>`,
    );
    const rows = (await snapshotPage(page)).split("\n");
    expect(rows).toContain("button text=Go [x] in=One Go [x] [disabled]");
  });

  it("masks a secret select's value, keeps a plain one", () => {
    expect(redactRow("select id=expMonth label=Expiry month options=01|02|03 [value=02]")).toBe(
      "select id=expMonth label=Expiry month options=01|02|03 [value=<redacted>]",
    );
    expect(redactRow("select label=Plan options=Free|Pro [value=Pro]")).toBe(
      "select label=Plan options=Free|Pro [value=Pro]",
    );
  });
});

describe("commands and failure kinds (Q1, Q5)", () => {
  it("takes a plain wait in ms, up to 10 s", () => {
    expect(commandSchema.safeParse({ cmd: "wait", ms: 300 }).success).toBe(true);
    expect(commandSchema.safeParse({ cmd: "wait", ms: 20_000 }).success).toBe(false);
  });

  it("counts an ambiguous target as a target miss", () => {
    const e =
      'ambiguous: {"role":"button","name":"Edit"} matches 3 visible elements; nothing was done';
    expect(cmdFailure(e)).toBe("target-miss");
    expect(missCause(e)).toBe("ambiguous");
  });
});

describe("hints: an unknown key is refused, never dropped (WA-1543)", () => {
  it("names the keys hints take", () => {
    const r = commandSchema.safeParse({ cmd: "click", hints: { label: "Name" } });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/hints take tag, role, name/);
    expect(
      commandSchema.safeParse({ cmd: "click", hints: { role: "button", name: "Go" } }).success,
    ).toBe(true);
  });
});
