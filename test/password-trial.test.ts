import { credentialSchema, memoryCredentials } from "credvault";
import { describe, expect, it } from "vitest";
import { LoginFailed, loginProvider, passwordOf, type SiteLogin } from "../src/auth/login.js";
import { settledBy, withPassword } from "../src/auth/password.js";
import type { FlowPage } from "../src/browser/flow.js";

const field = { role: "textbox", name: "Password" };

/** A site whose password is `real`; `misread`: it lets us in, but our flow reads that as a failure. */
function world(real: string, o: { misread?: boolean; case?: "password" | "code" } = {}) {
  const typed: string[] = [];
  let inside = false;
  const fp = {
    page: { screenshot: async () => Buffer.from("") },
    url: () => (inside ? "https://site.test/home" : "https://site.test/login"),
    text: async () => (inside ? "Welcome back" : "Sign in"),
    has: async () => false,
    open: async () => {},
    wait: async () => {},
    waitForUrl: async () => true,
    act: async (op: { kind: string; value?: string }) => {
      if (op.kind !== "fill") return;
      typed.push(op.value as string);
      inside = op.value === real;
    },
  } as unknown as FlowPage;
  const login: SiteLogin = {
    site: "site",
    home: "https://site.test/home",
    loggedIn: async () => inside,
    signIn: async (ctx) => {
      await ctx.fp.act({ kind: "fill", value: passwordOf("site", ctx.cred) }, field, {
        goal: "type password",
      });
      if (!inside) throw new LoginFailed("site", "wrong password", true, o.case ?? "password");
      if (o.misread) throw new LoginFailed("site", "a page we do not know");
    },
  };
  return { fp, login, typed };
}

const cred = (extra: object) =>
  credentialSchema.parse({ username: "u", password: "OLD-pass-1", ...extra });

async function signIn(
  w: ReturnType<typeof world>,
  extra: object = { tryingPassword: "NEW-pass-1" },
) {
  const store = memoryCredentials({ site: cred(extra) });
  const run = loginProvider([w.login], { credentials: store } as never);
  const out = await run(w.fp, "site").catch((e: Error) => e.message);
  const now = await store.get("site");
  return {
    out,
    typed: w.typed,
    password: now?.password,
    previous: now?.previousPassword,
    trying: now?.tryingPassword,
  };
}

describe("a password on trial: only a sign-in says which one works", () => {
  it("the site took the new one: it becomes the password, the old one steps back", async () => {
    expect(await signIn(world("NEW-pass-1"))).toEqual({
      out: "signed-in",
      typed: ["NEW-pass-1"],
      password: "NEW-pass-1",
      previous: "OLD-pass-1",
      trying: undefined,
    });
  });
  it("the site kept the old one: the new one is typed once, refused and dropped", async () => {
    expect(await signIn(world("OLD-pass-1"))).toMatchObject({
      out: "signed-in",
      typed: ["NEW-pass-1", "OLD-pass-1"],
      password: "OLD-pass-1",
      trying: undefined,
    });
  });
  it("neither works: both stay, two tries and no more", async () => {
    expect(await signIn(world("OTHER-pass-1"))).toMatchObject({
      out: expect.stringMatching(/wrong password/),
      typed: ["NEW-pass-1", "OLD-pass-1"],
      password: "OLD-pass-1",
      trying: "NEW-pass-1",
    });
  });
  it("the new one worked but our flow misread the page: the old one is never typed", async () => {
    expect(await signIn(world("NEW-pass-1", { misread: true }))).toMatchObject({
      out: "signed-in",
      typed: ["NEW-pass-1"],
      password: "NEW-pass-1",
      trying: undefined,
    });
  });
  it("the try failed at the code, past the password: the old one is never typed, both stay", async () => {
    expect(await signIn(world("OTHER-pass-1", { case: "code" }))).toMatchObject({
      typed: ["NEW-pass-1"],
      password: "OLD-pass-1",
      trying: "NEW-pass-1",
    });
  });
  it("no trial: one password typed, nothing stored", async () => {
    expect(await signIn(world("OLD-pass-1"), {})).toMatchObject({
      typed: ["OLD-pass-1"],
      password: "OLD-pass-1",
    });
  });
});

describe("the login's fields", () => {
  it("a password set by hand ends a trial", () => {
    const next = withPassword(cred({ tryingPassword: "NEW-pass-1" }), "mine");
    expect(next).toMatchObject({ password: "mine", previousPassword: "OLD-pass-1" });
    expect("tryingPassword" in next).toBe(false);
  });
  it("the same password again keeps the previous one", () => {
    expect(withPassword(cred({ previousPassword: "older" }), "OLD-pass-1").previousPassword).toBe(
      "older",
    );
  });
  it("some other typed value settles nothing", () => {
    expect(settledBy(cred({ tryingPassword: "NEW-pass-1" }), "a code")).toBeNull();
    expect(settledBy(cred({ tryingPassword: "NEW-pass-1" }), null)).toBeNull();
  });
});
