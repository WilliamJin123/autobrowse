import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CredentialStore, memoryCredentials } from "credvault";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type AccountAsk,
  accountFields,
  accountProvider,
  type MailAsk,
} from "../src/auth/account.js";
import { loginProvider, totpSource } from "../src/auth/index.js";
import type { PageField } from "../src/auth/page-login.js";
import { defineFlow, flowRunner } from "../src/browser/flow.js";

const field = (i: number, f: Partial<PageField>): PageField => ({
  i,
  name: null,
  placeholder: null,
  id: null,
  inputType: "text",
  autocomplete: "",
  maxLength: -1,
  form: 0,
  ...f,
});

describe("account form boxes", () => {
  it("a sign-up: the address, both passwords, no code", () => {
    const got = accountFields([
      field(0, { name: "firstName" }),
      field(1, { name: "email", inputType: "email" }),
      field(2, { name: "password", inputType: "password" }),
      field(3, { name: "confirmPassword", inputType: "password" }),
    ]);
    expect(got.emails.map((f) => f.i)).toEqual([1]);
    expect(got.passwords.map((f) => f.i)).toEqual([2, 3]);
    expect(got.code).toBeNull();
  });
  it("an address box named userName counts by its label (SuccessFactors)", () => {
    const got = accountFields([
      field(0, { name: "fbclc_userName", label: "Email Address: *" }),
      field(1, { name: "fbclc_emailConf", label: "Retype Email Address: *" }),
      field(2, { name: "fbclc_pwd", inputType: "password" }),
      field(3, { name: "userName", label: "User name" }),
    ]);
    expect(got.emails.map((f) => f.i)).toEqual([0, 1]);
  });
  it("a code box is a code, not an address", () => {
    const got = accountFields([field(0, { name: "verificationCode" })]);
    expect(got.code?.i).toBe(0);
    expect(got.emails).toEqual([]);
  });
});

// One company's portal: sign-in, sign-up, forgot password, a mailed reset link, a lockout switch.
describe("fp.account on a real page", () => {
  const EMAIL = "me@acme.test";
  let accounts = new Map<string, string>();
  let resets = new Map<string, string>();
  let locked = false;
  let verify = false;
  let session = false;
  let named = "";
  let slow = false;
  let dialog = false;
  let covered = false;
  let dropped = false;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
    });
    req.on("end", () => {
      const html = (b: string) =>
        res.writeHead(200, { "content-type": "text/html" }).end(`<html><body>${b}</body></html>`);
      const go = (to: string) => res.writeHead(302, { location: to }).end();
      const form = new URLSearchParams(body);
      const url = new URL(req.url ?? "/", "http://x");
      // SuccessFactors: a dialog over the sign-up form, closed at the click and answered late; a plain Sign In button, Enter posts the page's own form,
      // its close button and its hidden focus markers have no type (a submit button to the browser),
      // and an error line that shows as the address box is left moves the Forgot link from under the click
      if (url.pathname === "/signin" && dialog)
        return html(`<form method=post action=/signin><label>Email <input name=email></label><label>Choose password <input name=p1 type=password></label>
          <label>Retype <input name=p2 type=password></label><button type=submit>Apply</button>
          <a href="#" onclick="d.style.display = 'block'; document.getElementById('username').focus(); return false">Please sign in</a>
          <div role=dialog id=d style="display:${url.search ? "none" : "block"};position:fixed;inset:0;background:#fff">
          <button role=tab aria-hidden=true style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)"></button>
          <label>* Email Address: <input id=username onblur="e.style.display = this.value ? 'none' : 'block'"></label>
          <div id=e style="display:none;height:32px">An email address is required.</div><label>* Password: <input id=password type=password></label>
          <button type=button onclick="d.style.display = 'none'; setTimeout(() => go('/session', { email: username.value, password: password.value }), 1500)">Sign In</button>
          <br><a href=/forgot>Forgot your password?</a>
          <button title=Close aria-label=Close onclick="d.style.display = 'none'; return false"><span>&nbsp;</span></button></div></form>
          <script>if (d.style.display === "block") document.getElementById("username").focus();
            function go(to, v) { const f = document.createElement("form"); f.method = "post"; f.action = to;
            for (const k in v) { const i = document.createElement("input"); i.name = k; i.value = v[k]; f.append(i); }
            document.body.append(f); f.submit(); }</script>`);
      // Workday: the real submit is aria-hidden, under a [role=button] that takes the click
      if (url.pathname === "/signin" && covered && req.method === "GET")
        return html(`<form method=post action=/session><label>Email <input name=email type=email></label>
          <label>Password <input name=password type=password></label><div style="position:relative;width:120px;height:40px">
          <button type=submit tabindex=-2 aria-hidden=true style="width:120px;height:40px">Sign In</button>
          <div role=button tabindex=0 aria-label="Sign In" style="position:absolute;inset:0" onclick="this.closest('form').submit()"></div></div></form>`);
      if (url.pathname === "/signin" && req.method === "GET")
        return html(`<form method=post action=/session><label>Email <input name=email type=email></label>
          <label>Password <input name=password type=password></label><button>Sign in</button></form>
          <a href=/register>Create an account</a> <a href=/forgot>Forgot password?</a>`);
      if (url.pathname === "/session") {
        if (locked) return html("<p>Your account is locked. Call us.</p>");
        if (accounts.get(form.get("email") ?? "") === form.get("password")) {
          session = true;
          return go("/home");
        }
        // an empty page first, then the form again: never "signed in"
        if (dialog)
          return html(
            `<p>One moment</p><script>setTimeout(() => { location.href = "/signin?again"; }, 1200)</script>`,
          );
        if (slow)
          return html(
            `<p>One moment</p><script>setTimeout(() => { location.href = "/signin"; }, 1200)</script>`,
          );
        return go("/signin");
      }
      if (url.pathname === "/register" && req.method === "GET")
        return html(`<form method=post action=/register><label>First name <input name=first></label>
          <label>Email <input name=email type=email></label><label>Password <input name=pw type=password></label>
          <label>Confirm password <input name=pw2 type=password></label><button type=submit>Create account</button></form>`);
      if (url.pathname === "/register" && dropped) return res.destroy();
      if (url.pathname === "/register") {
        const email = form.get("email") ?? "";
        named = form.get("first") ?? "";
        if (accounts.has(email)) return html("<p>An account with this email already exists.</p>");
        if (form.get("pw") !== form.get("pw2")) return go("/register");
        accounts.set(email, form.get("pw") ?? "");
        if (verify) return html("<p>Check your email to verify your account.</p>");
        session = true;
        return go("/home");
      }
      if (url.pathname === "/verify") return go("/signin");
      if (url.pathname === "/forgot" && req.method === "GET")
        return html(
          `<form method=post action=/forgot><label>Email <input name=email type=email></label><button>Send link</button></form>`,
        );
      if (url.pathname === "/forgot") {
        const email = form.get("email") ?? "";
        if (accounts.has(email)) resets.set(email, "tok1");
        return html("<p>If we know the address, a link is on its way.</p>");
      }
      if (url.pathname === "/reset" && req.method === "GET")
        return html(`<form method=post action=/reset?t=${url.searchParams.get("t")}><label>New password <input name=a type=password autocomplete=new-password></label>
          <label>Confirm <input name=b type=password autocomplete=new-password></label><button>Save</button></form>`);
      if (url.pathname === "/reset") {
        const email = [...resets].find(([, t]) => t === url.searchParams.get("t"))?.[0];
        if (!email || form.get("a") !== form.get("b"))
          return go(`/reset?t=${url.searchParams.get("t")}`);
        accounts.set(email, form.get("a") ?? "");
        return go("/signin");
      }
      return html(session ? "<p>Your applications</p>" : "<p>Welcome</p>");
    });
  });
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  beforeEach(() => {
    accounts = new Map();
    resets = new Map();
    locked = false;
    verify = false;
    session = false;
    named = "";
    slow = false;
    dialog = false;
    covered = false;
    dropped = false;
  });

  const mail = (asked: MailAsk[]) => ({
    async link(a: MailAsk) {
      asked.push(a);
      if (a.kind === "verify") return `${base}/verify`;
      const t = resets.get(a.email);
      return t ? `${base}/reset?t=${t}` : null;
    },
  });
  const run = (store: CredentialStore, asked: MailAsk[] = [], login = "acme@co") => {
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-account-"));
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "p"),
        artifactsDir: join(dir, "a"),
        headless: true,
      },
      {
        pace: null,
        login: loginProvider([], { credentials: store, codes: totpSource() }),
        account: accountProvider({ store, mail: mail(asked), draw: () => "fresh-Pass-1234567890" }),
      },
    );
    const ask: AccountAsk = {
      login,
      email: EMAIL,
      company: "acme",
      fill: async (fp) =>
        fp.act(
          { kind: "fill", value: "Will" },
          { css: "input[name=first]" },
          { goal: "first name" },
        ),
    };
    return runner.run(
      defineFlow<undefined, string>({
        site: "acme",
        name: "apply",
        async run(fp) {
          await fp.open(`${base}/signin`, { allowWall: true });
          if (!fp.account) throw new Error("no fp.account");
          return fp.account(ask);
        },
      }),
      undefined,
    );
  };

  it("no stored login: mints, stores first, makes the account, signs in", async () => {
    const store = memoryCredentials({});
    expect(await run(store)).toBe("made");
    const cred = await store.get("acme@co");
    expect(cred?.password).toHaveLength(16);
    expect(cred?.madeAt).toBeTruthy();
    expect(accounts.get(EMAIL)).toBe(cred?.password);
    expect(named).toBe("Will");
    expect(session).toBe(true);
  }, 60_000);

  it("the stored login works: one sign-in, no mail", async () => {
    accounts.set(EMAIL, "right-one");
    const asked: MailAsk[] = [];
    expect(
      await run(
        memoryCredentials({ "acme@co": { username: EMAIL, password: "right-one" } }),
        asked,
      ),
    ).toBe("signed-in");
    expect(asked).toEqual([]);
  }, 60_000);

  it("refused: a reset by mail sets a fresh password, stored first, the old kept", async () => {
    accounts.set(EMAIL, "theirs");
    const store = memoryCredentials({ "acme@co": { username: EMAIL, password: "stale" } });
    const asked: MailAsk[] = [];
    expect(await run(store, asked)).toBe("reset");
    const cred = await store.get("acme@co");
    expect(cred?.password).toBe("fresh-Pass-1234567890");
    expect(cred?.previousPassword).toBe("stale");
    expect(accounts.get(EMAIL)).toBe("fresh-Pass-1234567890");
    expect(asked.map((a) => [a.kind, a.company])).toEqual([["reset", "acme"]]);
    expect(session).toBe(true);
  }, 60_000);

  it("a sign-in dialog over a sign-up form: the dialog's boxes are the sign-in", async () => {
    accounts.set(EMAIL, "right-one");
    dialog = true;
    const store = memoryCredentials({ "acme@co": { username: EMAIL, password: "right-one" } });
    expect(await run(store)).toBe("signed-in");
    expect(session).toBe(true);
  }, 60_000);

  it("a submit hidden under a role=button: the button over it is clicked", async () => {
    accounts.set(EMAIL, "right-one");
    covered = true;
    const store = memoryCredentials({ "acme@co": { username: EMAIL, password: "right-one" } });
    expect(await run(store)).toBe("signed-in");
    expect(session).toBe(true);
  }, 60_000);

  it("that dialog, a stale password: its Forgot link moves as the address box is left, and the reset signs in", async () => {
    accounts.set(EMAIL, "theirs");
    dialog = true;
    const asked: MailAsk[] = [];
    const store = memoryCredentials({ "acme@co": { username: EMAIL, password: "stale" } });
    expect(await run(store, asked)).toBe("reset");
    expect(asked.map((a) => a.kind)).toEqual(["reset"]);
    expect(session).toBe(true);
  }, 60_000);

  it("refused, but the form comes back late: still a refusal, so a reset", async () => {
    accounts.set(EMAIL, "theirs");
    slow = true;
    const store = memoryCredentials({ "acme@co": { username: EMAIL, password: "stale" } });
    expect(await run(store)).toBe("reset");
  }, 60_000);

  it("none stored, the portal says it exists: a reset", async () => {
    accounts.set(EMAIL, "theirs");
    const store = memoryCredentials({});
    expect(await run(store)).toBe("reset");
    expect(accounts.get(EMAIL)).toBe((await store.get("acme@co"))?.password);
  }, 60_000);

  it("refused and no reset mail: no account at this company, so it makes one", async () => {
    const store = memoryCredentials({ "acme@co": { username: EMAIL, password: "shared-one" } });
    expect(await run(store)).toBe("made");
    expect(accounts.get(EMAIL)).toBe("shared-one");
  }, 60_000);

  it("a sign-up whose request fails made no account", async () => {
    dropped = true;
    const store = memoryCredentials({});
    const err = await run(store).catch((e: unknown) => e);
    expect(String(err)).toContain('failed to load at "create the account"');
    expect((await store.get("acme@co"))?.madeAt).toBeUndefined();
  }, 60_000);

  it("a verify mail after the sign-up: the link, then one sign-in", async () => {
    verify = true;
    const asked: MailAsk[] = [];
    expect(await run(memoryCredentials({}), asked)).toBe("made");
    expect(asked.map((a) => a.kind)).toEqual(["verify"]);
    expect(session).toBe(true);
  }, 60_000);

  it("a lockout stops: sign-in refused, no reset", async () => {
    accounts.set(EMAIL, "theirs");
    locked = true;
    const asked: MailAsk[] = [];
    const err = await run(
      memoryCredentials({ "acme@co": { username: EMAIL, password: "x" } }),
      asked,
    ).catch((e: unknown) => e);
    expect(String(err)).toContain("sign-in refused: acme@co");
    expect(asked).toEqual([]);
  }, 60_000);

  it("a Google login is never reset or made", async () => {
    const asked: MailAsk[] = [];
    const err = await run(memoryCredentials({}), asked, "google@co").catch((e: unknown) => e);
    expect(String(err)).toContain("never reset or made");
    expect(accounts.size).toBe(0);
    expect(asked).toEqual([]);
  }, 60_000);
});
