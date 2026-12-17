import { describe, expect, it } from "vitest";
import { handoffText, restore, restorePlan } from "../src/app/task-resume.js";
import type { Command } from "../src/explore/commands.js";
import { ONCE_CLICK, onceEnd, onceStart } from "../src/explore/once.js";
import type { Action, LocatorHints } from "../src/recorder/types.js";
import { memorySendJournal } from "../src/sites/send-journal.js";

const h = (name: string): LocatorHints => ({
  tag: "input",
  role: "textbox",
  name,
  text: null,
  placeholder: null,
  id: null,
  testId: null,
  href: null,
  inputType: null,
});
const A = "https://jobs.test/apply/step";
const acts: Action[] = [
  { kind: "navigate", t: 0, url: "https://jobs.test/login" },
  {
    kind: "input",
    t: 1,
    url: "https://jobs.test/login",
    target: h("Email"),
    value: "w@x.test",
    redacted: false,
  },
  { kind: "click", t: 2, url: A, target: h("Next") } as Action,
  { kind: "input", t: 3, url: A, target: h("First name"), value: "Will", redacted: false },
  {
    kind: "input",
    t: 4,
    url: A,
    target: h("Password"),
    value: "<redacted>",
    redacted: true,
    secret: "password",
  },
  { kind: "input", t: 5, url: A, target: h("SSN"), value: "<redacted>", redacted: true },
  { kind: "select", t: 6, url: A, target: h("Country"), value: "Canada" },
  { kind: "input", t: 7, url: A, target: h("First name"), value: "William", redacted: false },
];

describe("the restore plan", () => {
  it("fills after the last screen change, last value per field; a hidden value is lost", () => {
    const p = restorePlan(acts);
    expect(p.url).toBe(A);
    expect(p.cmds.map((c) => [c.cmd, c.hints.name, "value" in c ? c.value : c.secret])).toEqual([
      ["fill", "First name", "William"],
      ["place", "Password", "password"],
      ["select", "Country", "Canada"],
    ]);
    expect(p.lost).toEqual(["SSN"]);
  });
  it("an empty journal: nothing to open", () => {
    expect(restorePlan([])).toEqual({ url: null, cmds: [], lost: [] });
  });
  it("a form that keeps no draft opens on its first page, and the hand-off says fill it all", () => {
    const first = "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/0713-a";
    const q = "?dcr_ci=Acme";
    const late: Action[] = [
      { kind: "navigate", t: 0, url: `${first}${q}` },
      { kind: "input", t: 1, url: `${first}/screening${q}`, target: h("Pay"), value: "30" },
    ];
    const p = restorePlan(late);
    expect(p).toEqual({ url: `${first}${q}`, cmds: [], lost: [] });
    const text = handoffText({ acts: late, stops: [], once: [], restored: null, url: p.url });
    expect(text).toContain("Fill every page again");
    expect(text).not.toContain("never start over");
    // page one itself resumes as before
    expect(restorePlan([{ ...late[1], url: `${first}${q}` } as Action]).cmds).toHaveLength(1);
  });
  it("stops at the first field that fails", async () => {
    const p = restorePlan(acts);
    const r = await restore(p, async (c) => {
      if (c.cmd === "place") throw new Error("no element named Password\nmore");
    });
    expect(r).toEqual({
      done: ["First name"],
      stopped: { field: "Password", why: "no element named Password" },
      lost: ["SSN"],
    });
  });
});

describe("the hand-off", () => {
  it("is null on a first run", () => {
    expect(handoffText({ acts: [], stops: [], once: [], restored: null, url: null })).toBeNull();
  });
  it("names the page, the stops, the restore, the open once acts and the last acts", () => {
    const text = handoffText({
      acts,
      stops: [{ at: "2026-12-10T10:00:00Z", status: "needs-human", why: "the start date?" }],
      once: [
        {
          key: "submit-1",
          site: "s",
          method: "explore",
          path: "click",
          account: null,
          input: {},
          startedAt: "2026-12-10T09:59:00Z",
          submitted: true,
          tries: 0,
        },
      ],
      restored: { done: ["First name"], stopped: null, lost: ["SSN"] },
      url: A,
    }) as string;
    expect(text).toContain(`on the page it ended on: ${A}`);
    expect(text).toContain("- 2026-12-10T10:00 needs-human: the start date?");
    expect(text).toContain('Filled again on this page: "First name".');
    expect(text).toContain('Hidden as typed, not filled again: "SSN".');
    expect(text).toContain("- submit-1 (click at 2026-12-10T09:59): no answer was seen");
    expect(text).toContain('- place "Password" ← password');
    expect(text).toContain('- fill "SSN" = (hidden)');
  });
});

describe("once acts", () => {
  const click = { cmd: "click", hints: { name: "Submit" } } as Command;
  it("reads submit, send and pay; not next or save", () => {
    for (const t of ["Submit application", "Send", "Pay now", "Place order"])
      expect(ONCE_CLICK.test(t)).toBe(true);
    for (const t of ["Next", "Save and continue", "Submitted applications list"])
      expect(ONCE_CLICK.test(t)).toBe(false);
  });
  it("needs an id; a submitted record holds until resend; not sent lets it act", () => {
    const j = memorySendJournal();
    expect(onceStart(j, null, click, { site: "s", resend: false })?.status).toBe(400);
    expect(onceStart(j, "a", click, { site: "s", resend: false })).toBeNull();
    expect(j.get("a")?.submitted).toBe(true);
    expect(onceStart(j, "a", click, { site: "s", resend: false })?.status).toBe(409);
    onceEnd(j, "a", { ok: true, url: "u", invalid: 0 });
    expect(onceStart(j, "a", click, { site: "s", resend: false })?.body.error).toMatch(/went out/);
    expect(onceStart(j, "a", click, { site: "s", resend: true })).toBeNull();
    expect(onceStart(j, "b", click, { site: "s", resend: false })).toBeNull();
    onceEnd(j, "b", { ok: true, url: "u", invalid: 2 });
    expect(j.get("b")?.verdict?.verdict).toBe("not_sent");
    expect(onceStart(j, "b", click, { site: "s", resend: false })).toBeNull();
    onceEnd(j, "b", { ok: false, missed: false, error: "browser gone" });
    expect(j.get("b")?.verdict).toBeUndefined();
  });
});
