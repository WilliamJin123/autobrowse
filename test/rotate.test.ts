import { memoryCredentials } from "credvault";
import { describe, expect, it } from "vitest";
import { rotatePasswordFlow } from "../src/auth/rotate.js";
import type { FlowPage, Op } from "../src/browser/flow.js";
import type { Hints } from "../src/browser/locate.js";
import { NeedsHuman } from "../src/browser/session.js";

function fakePage(script: { text: string[]; present?: (h: Hints) => boolean; url?: string }) {
  const acts: Array<{ op: Op; hints: Hints }> = [];
  let i = 0;
  const fp: FlowPage = {
    captcha: async () => ({ solved: false, kind: null, vendor: null, reason: "fake" }),
    page: {} as FlowPage["page"],
    async open() {},
    url: () => script.url ?? "https://site.test/password",
    text: async () => script.text[Math.min(i, script.text.length - 1)] ?? "",
    html: async () => "",
    has: async (h) => script.present?.(h) ?? true,
    wait: async () => {},
    answer: async () => {},
    waitForUrl: async () => true,
    nextPage: async () => null,
    pages: () => [],
    switchTo() {},
    async act(op, hints) {
      acts.push({ op, hints });
      if (op.kind === "click") i++;
    },
    async signIn() {
      return "no-login" as const;
    },
    human(reason) {
      throw new NeedsHuman(reason);
    },
  };
  return { fp, acts };
}

const login = {
  site: "site",
  passwordChange: {
    url: "https://site.test/password",
    current: { role: "textbox", name: "Current password" },
    next: { role: "textbox", name: "New password" },
    confirm: { role: "textbox", name: "Confirm" },
    submit: { role: "button", name: "Change" },
    done: /password changed/i,
  },
};

describe("rotatePasswordFlow", () => {
  it("saves the new password beside the old one before the click, and moves nothing itself", async () => {
    const store = memoryCredentials({ site: { username: "u", password: "old" } });
    const { fp, acts } = fakePage({ text: ["Change your password", "Password changed"] });
    const act = fp.act.bind(fp);
    let atClick: unknown;
    fp.act = async (op, hints, o) => {
      if (op.kind === "click") atClick = (await store.get("site"))?.tryingPassword;
      return act(op, hints, o);
    };
    const out = await rotatePasswordFlow(login, store, () => "NEW-pass-1234").run(fp, undefined);
    expect(out).toMatch(/says the password changed/);
    expect(atClick).toBe("NEW-pass-1234");
    expect(await store.get("site")).toMatchObject({
      password: "old",
      tryingPassword: "NEW-pass-1234",
    });
    const fills = acts.map((a) => (a.op.kind === "fill" ? a.op.value : `click ${a.hints.name}`));
    expect(fills).toEqual(["old", "NEW-pass-1234", "NEW-pass-1234", "click Change"]);
  });
  it("words like 'too weak' or 'incorrect' decide nothing: both passwords stay", async () => {
    const store = memoryCredentials({ site: { username: "u", password: "old" } });
    const { fp } = fakePage({ text: ["Change your password", "That password is too weak"] });
    expect(await rotatePasswordFlow(login, store, () => "x").run(fp, undefined)).toMatch(
      /did not confirm/,
    );
    expect(await store.get("site")).toMatchObject({ password: "old", tryingPassword: "x" });
  });
  it("starts no second change while one is not proven", async () => {
    const store = memoryCredentials({
      site: { username: "u", password: "old", tryingPassword: "new" } as never,
    });
    const { fp, acts } = fakePage({ text: ["Change your password"] });
    await expect(rotatePasswordFlow(login, store, () => "x").run(fp, undefined)).rejects.toThrow(
      /no sign-in has proven/,
    );
    expect(acts).toEqual([]);
  });
  it("needs a known change-password page", () => {
    expect(() => rotatePasswordFlow({ site: "x" }, memoryCredentials())).toThrow(
      /no change-password/,
    );
  });
});
