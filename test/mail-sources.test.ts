// WA-1588: one mail module, a source list per account (designs/2026-12-04-email-codes.md, v2).
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Message, typedInMemory } from "../src/auth/codes.js";
import { emailCode, emailLink, emailMail, mailSources } from "../src/mail/email.js";
import { MailMiss, mailbox } from "../src/mail/mailbox.js";
import { codeOf, mailedPassword, pickCode, pickLink, wordsOf } from "../src/mail/match.js";
import { mailDiff, migrateMail } from "../src/mail/migrate.js";
import { raceSources } from "../src/mail/race.js";
import { defaultMail, mailSpecs, parseSpec, sourceOf, specName } from "../src/mail/registry.js";
import type { MailSource, MailSpec } from "../src/mail/source.js";

const mail = (over: Partial<Message> & { at: Date }): Message => ({
  from: "Acme <no-reply@acme.example>",
  subject: "Your verification code",
  text: "",
  ...over,
});
const T0 = new Date("2026-12-05T12:00:00Z");
const plus = (s: number) => new Date(T0.getTime() + s * 1000);

describe("sources", () => {
  const asked: string[] = [];
  const gmail = {
    recent: async (inbox: string, _since: Date, o?: { to?: string }) => {
      asked.push(o?.to ? `${inbox} to:${o.to}` : inbox);
      return [];
    },
  };
  const ctx = { address: "me@uni.example", gmail };

  it("gmail-api reads the address's own inbox; forward reads the inbox by To", async () => {
    asked.length = 0;
    const own = sourceOf({ via: "gmail-api" }, ctx);
    const fwd = sourceOf({ via: "forward", inbox: "Dump@Gmail.example" }, ctx);
    await own.read({ since: T0 });
    await fwd.read({ since: T0 });
    expect(asked).toEqual(["me@uni.example", "dump@gmail.example to:me@uni.example"]);
    expect([own.id, fwd.id]).toEqual(["gmail-api", "forward(dump@gmail.example)"]);
    expect([own.everyMs, fwd.everyMs]).toEqual([3_000, 3_000]);
  });

  it("the registry names the known kinds; the short form parses and prints back", () => {
    expect(() => sourceOf({ via: "pigeon" }, ctx)).toThrow(
      /unknown mail source "pigeon": known gmail-api, forward, outlook-web/,
    );
    expect(() => sourceOf({ via: "forward" }, ctx)).toThrow(/mail source forward/);
    expect(() => parseSpec("gmail-api:x")).toThrow(/takes no value/);
    const spec = parseSpec("outlook-web:outlook@uw");
    expect(spec).toEqual({ via: "outlook-web", profile: "outlook@uw" });
    expect(specName(spec)).toBe("outlook-web(outlook@uw)");
  });

  it("an account's list wins; none: its own Gmail when a token or the Workspace reads it", () => {
    const o = {
      env: (n: string) => (n === "GMAIL_REFRESH_TOKEN__A_GMAIL_EXAMPLE" ? "t" : undefined),
      workspaceDomain: "work.example",
    };
    const list: { address: string; mail?: MailSpec[] }[] = [
      { address: "a@gmail.example", mail: [] },
      { address: "B@uni.example", mail: [{ via: "forward", inbox: "a@gmail.example" }] },
    ];
    expect(mailSpecs("a@gmail.example", list, o)).toEqual([]);
    expect(mailSpecs("b@uni.example", list, o)).toEqual([
      { via: "forward", inbox: "a@gmail.example" },
    ]);
    expect(defaultMail("a@gmail.example", o)).toEqual([{ via: "gmail-api" }]);
    expect(defaultMail("x@work.example", o)).toEqual([{ via: "gmail-api" }]);
    expect(defaultMail("x@else.example", o)).toEqual([]);
  });
});

describe("the race", () => {
  afterEach(() => vi.useRealTimers());
  const source = (id: string, everyMs: number, reads: Array<() => Promise<Message[]>>) => {
    let i = 0;
    const s: MailSource & { calls: () => number } = {
      id,
      everyMs,
      read: () => {
        const r = reads[Math.min(i, reads.length - 1)] as () => Promise<Message[]>;
        i++;
        return r();
      },
      calls: () => i,
    };
    return s;
  };
  const code = (n: string, at = plus(1)) => mail({ text: `code: ${n}`, at });
  const pick = (mails: Message[]) => mails.map(codeOf).find(Boolean) ?? null;
  const slow = (ms: number, m: Message[]) => () =>
    new Promise<Message[]>((ok) => setTimeout(() => ok(m), ms));

  it("the fast source wins when it has the mail", async () => {
    vi.useFakeTimers();
    const fast = source("forward(x)", 3_000, [slow(1_000, [code("111111")])]);
    const web = source("outlook-web(p)", 10_000, [slow(15_000, [code("111111")])]);
    const run = raceSources([fast, web], T0, pick, { timeoutMs: 90_000 });
    await vi.advanceTimersByTimeAsync(1_000);
    const got = await run;
    expect(got.hit).toBe("111111");
    expect(got.results).toEqual([{ id: "forward(x)", mails: 1 }, { id: "outlook-web(p)" }]);
  });

  it("the slow source wins when the fast one has nothing (a forward that drops mail)", async () => {
    vi.useFakeTimers();
    const fast = source("forward(x)", 3_000, [slow(1_000, [])]);
    const web = source("outlook-web(p)", 10_000, [slow(15_000, [code("222222")])]);
    const run = raceSources([fast, web], T0, pick, { timeoutMs: 90_000 });
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await run).hit).toBe("222222");
    // the forward kept polling meanwhile: 1 s read + 3 s wait each
    expect(fast.calls()).toBeGreaterThanOrEqual(4);
  });

  it("a source that throws is skipped and its error kept; the deadline ends a hung read", async () => {
    vi.useFakeTimers();
    const broken = source("gmail-api", 3_000, [() => Promise.reject(new Error("invalid_grant"))]);
    const hung = source("outlook-web(p)", 10_000, [() => new Promise<Message[]>(() => {})]);
    const run = raceSources([broken, hung], T0, pick, { timeoutMs: 20_000 });
    await vi.advanceTimersByTimeAsync(20_000);
    const got = await run;
    expect(got.hit).toBeNull();
    expect(got.results).toEqual([
      { id: "gmail-api", error: "invalid_grant" },
      { id: "outlook-web(p)" },
    ]);
    expect(broken.calls()).toBeGreaterThanOrEqual(6);
  });

  it("an abort ends the race at once", async () => {
    vi.useFakeTimers();
    const ask = new AbortController();
    const quiet = source("forward(x)", 3_000, [async () => []]);
    const run = raceSources([quiet], T0, pick, { timeoutMs: 90_000, signal: ask.signal });
    await vi.advanceTimersByTimeAsync(5_000);
    ask.abort();
    expect((await run).hit).toBeNull();
  });
});

describe("the matcher", () => {
  const none = () => false;
  it("1. the window: since minus 60 s still counts, older does not", () => {
    const m = [mail({ text: "code: 123456", at: plus(-50) })];
    expect(pickCode(m, { since: T0 }, none)?.code).toBe("123456");
    expect(pickCode([mail({ text: "code: 123456", at: plus(-70) })], { since: T0 }, none)).toBe(
      null,
    );
  });
  it("2. a code mail only: a receipt's req number is no code", () => {
    const receipt = mail({ subject: "Thanks for applying", text: "req 20261234", at: plus(5) });
    expect(pickCode([receipt], { since: T0 }, none)).toBeNull();
  });
  it("3. any one word picks; case and marks dropped", () => {
    const gm = mail({
      from: "GM <no-reply@oracle.gmfinancial.example>",
      text: "pass code : 445566",
      at: plus(2),
    });
    expect(pickCode([gm], { since: T0, match: ["tenant-42", "GM Financial"] }, none)?.code).toBe(
      "445566",
    );
    expect(pickCode([gm], { since: T0, match: ["dell"] }, none)).toBeNull();
    expect(wordsOf(["GM", " a.b", "Dell", ""])).toEqual(["gm", "a.b", "dell"]);
  });
  it("3b. a short word is a word of its own, never any mail (cn took MIT's reset mail, 12-26)", () => {
    const at = plus(5);
    const other = mail({
      at,
      from: "MIT Lincoln Laboratory <hr@sapsf.example>",
      subject: "Password Reset",
      text: "Pick one: https://sapsf.example/reset?t=xcn9 or call mcn. Temporary password: Ab12Cd34",
    });
    const ours = { ...other, from: "CN Careers <hr@sapsf.example>" };
    for (const match of ["cn", ["CN"]]) {
      const ask = { since: T0, match, reset: true };
      expect(pickLink([other], ask, none)).toBeNull();
      expect(mailedPassword([other], ask)).toBeNull();
      expect(mailedPassword([ours], ask)?.password).toBe("Ab12Cd34");
      expect(pickCode([{ ...other, text: "Your code: 123456" }], ask, none)).toBeNull();
    }
    // Not Latin letters: still a word, not a wildcard.
    expect(mailedPassword([other], { since: T0, match: "株式会社" })).toBeNull();
  });
  it("4. a prefer word in the sender or subject first, then newest", () => {
    const old = mail({ from: "Dell <d@dell.example>", text: "code: 111111", at: plus(1) });
    const newer = mail({ text: "code: 222222", at: plus(9) });
    expect(pickCode([old, newer], { since: T0 }, none)?.code).toBe("222222");
    expect(pickCode([old, newer], { since: T0, prefer: ["dell"] }, none)?.code).toBe("111111");
  });
  it("4b. preferOnly: another sender's code is left alone; no words given, any code", () => {
    const other = mail({ text: "code: 222222", at: plus(9) });
    const ask = { since: T0, preferOnly: true };
    expect(pickCode([other], { ...ask, prefer: ["dell"] }, none)).toBeNull();
    expect(pickCode([other], ask, none)?.code).toBe("222222");
  });
  it("5. never a spent code", () => {
    const a = mail({ text: "code: 111111", at: plus(1) });
    const b = mail({ text: "code: 222222", at: plus(9) });
    expect(pickCode([a, b], { since: T0 }, (c) => c === "222222")?.code).toBe("111111");
  });
  it("6. extraction falls through: text, then HTML, then spaced digits", () => {
    expect(codeOf(mail({ text: "Your code: 987654", at: T0 }))).toBe("987654");
    expect(
      codeOf(mail({ text: "", html: "<p>Use <b>code</b> <span>314159</span></p>", at: T0 })),
    ).toBe("314159");
    expect(codeOf(mail({ subject: "Sign in", text: "Enter 1 2 3 4 5 6 to go on", at: T0 }))).toBe(
      "123456",
    );
  });
  it("links: a verify mail's link, on the host asked, never a spent one", () => {
    const wd = mail({
      from: "Dell <no-reply@myworkday.example>",
      subject: "Verify your candidate account",
      text: "",
      html: '<a href="https://dell.wd1.myworkdayjobs.com/verify?token=abc">Verify Account</a> <a href="https://x.example/unsubscribe">unsubscribe</a>',
      at: plus(3),
    });
    const ask = { since: T0, match: ["dell"], host: "myworkdayjobs.com" };
    expect(pickLink([wd], ask, none)?.link).toBe(
      "https://dell.wd1.myworkdayjobs.com/verify?token=abc",
    );
    expect(pickLink([wd], { ...ask, host: "greenhouse.io" }, none)).toBeNull();
    expect(pickLink([wd], ask, () => true)).toBeNull();
  });
  it("links: reset asks take a reset mail's link, not a verify one", () => {
    const rs = mail({
      from: "Paycom <systemmessage@paycom.example>",
      subject: "Password Reset Request",
      text: "",
      html: '<a href="https://paycom.example/web.php/reset?k=1">https://paycom.example/web.php/reset?k=1</a>',
      at: plus(3),
    });
    const ask = { since: T0, match: ["paycom"] };
    expect(pickLink([rs], ask, none)).toBeNull();
    expect(pickLink([rs], { ...ask, reset: true }, none)?.link).toBe(
      "https://paycom.example/web.php/reset?k=1",
    );
  });
});

describe("the mailbox", () => {
  const W3 = "w3@uni.example";
  const box = (reads: Record<string, () => Promise<Message[]>>, spent = typedInMemory()) =>
    mailbox({
      specs: () => [
        { via: "outlook-web", profile: "outlook@uw" },
        { via: "forward", inbox: "dump@gmail.example" },
      ],
      context: (address) => ({
        address,
        gmail: { recent: () => (reads.forward ?? (async () => []))() },
        outlook: () => (reads.web ?? (async () => []))(),
      }),
      spent,
    });

  it("a code another source showed is spent for the address, whichever source shows it next", async () => {
    const m = [mail({ text: "code: 777777", at: plus(1) })];
    const b = box({ web: async () => m, forward: async () => m });
    expect(await b.code(W3, { since: T0 })).toBe("777777");
    await expect(b.code(W3, { since: T0, timeoutMs: 50 })).rejects.toBeInstanceOf(MailMiss);
  });

  it("a miss lists each source's result and the code mails it turned away", async () => {
    const other = mail({ from: "Uber <u@uber.example>", text: "code: 121212", at: plus(1) });
    const b = box({
      web: () => Promise.reject(new Error("signed out")),
      forward: async () => [other],
    });
    const err = await b.code(W3, { since: T0, match: ["dell"], timeoutMs: 50 }).catch((e) => e);
    expect(err).toBeInstanceOf(MailMiss);
    expect(err.message).toMatch(/no code for w3@uni\.example .* \(match: dell\)/);
    expect(err.message).toContain("outlook-web(outlook@uw): error: signed out");
    expect(err.message).toContain("forward(dump@gmail.example): 1 mail(s)");
    expect(err.message).toContain('Uber <u@uber.example> "Your verification code" (other words)');
  });

  it("emailLink takes the link once; emailMail rows carry their source, errors beside them", async () => {
    const verify = mail({
      subject: "Verify your email",
      text: "Open https://acme.example/confirm?t=1 to go on",
      at: plus(2),
    });
    const b = box({
      web: () => Promise.reject(new Error("signed out")),
      forward: async () => [verify],
    });
    expect(await emailLink(W3, { since: T0, box: b })).toBe("https://acme.example/confirm?t=1");
    await expect(emailLink(W3, { since: T0, timeoutMs: 50, box: b })).rejects.toThrow(
      /no link for/,
    );
    const { mails, sources } = await emailMail(W3, { since: T0, box: b });
    expect(mails.map((m) => m.source)).toEqual(["forward(dump@gmail.example)"]);
    expect(sources).toEqual([
      { id: "outlook-web(outlook@uw)", error: "signed out" },
      { id: "forward(dump@gmail.example)", mails: 1 },
    ]);
    expect(await mailSources(W3, { box: b })).toHaveLength(2);
    expect(
      await emailCode(W3, { since: T0, timeoutMs: 50, box: b }).catch((e) => e),
    ).toBeInstanceOf(MailMiss);
  });

  it("an address nothing reads names the fix", async () => {
    const b = mailbox({
      specs: () => [],
      context: (address) => ({ address, gmail: { recent: async () => [] } }),
      spent: typedInMemory(),
    });
    await expect(b.code("x@else.example", { since: T0 })).rejects.toThrow(
      /no mail source reads it/,
    );
  });
});

describe("migrate-mail", () => {
  // the shapes of the owner's 7 accounts (designs/2026-12-04-email-codes.md, "Migration")
  const records = [
    { address: "jin@gmail.example", at: "google", for: ["pays"], profile: "google" },
    { address: "will@site.example", at: "google", for: ["default"] },
    { address: "dump@gmail.example", at: "google", for: ["sends"] },
    { address: "lana@gmail.example", at: "google", for: [], profile: "google@lana" },
    { address: "w@work.example", at: "google", for: ["signup"], profile: "google@wren" },
    { address: "w@dead.example", at: "google", for: [] },
    {
      address: "w3@uni.example",
      at: "microsoft",
      for: ["school"],
      profile: "outlook@uw",
      tokenBlocked: "tenant",
      inbox: "web",
    },
  ];
  const state = (a: string) =>
    a === "w@dead.example" ? "dead" : a.endsWith("@uni.example") ? "none" : "reads";
  const forwards = "w3@uni.example=dump@gmail.example";

  it("each record gets its list; inbox goes; a dead token pins []", () => {
    const out = migrateMail(records, forwards, { gmail: state });
    expect(out.map((r) => [r.address, r.mail])).toEqual([
      ["jin@gmail.example", [{ via: "gmail-api" }]],
      ["will@site.example", [{ via: "gmail-api" }]],
      ["dump@gmail.example", [{ via: "gmail-api" }]],
      ["lana@gmail.example", [{ via: "gmail-api" }]],
      ["w@work.example", [{ via: "gmail-api" }]],
      ["w@dead.example", []],
      [
        "w3@uni.example",
        [
          { via: "outlook-web", profile: "outlook@uw" },
          { via: "forward", inbox: "dump@gmail.example" },
        ],
      ],
    ]);
    expect(out.some((r) => "inbox" in r)).toBe(false);
    expect(out[6]?.tokenBlocked).toBe("tenant");
  });

  it("an account nothing reads yet stays off the list, so a later consent reads it", () => {
    const [out] = migrateMail([{ address: "new@else.example" }], "", { gmail: () => "none" });
    expect(out).not.toHaveProperty("mail");
  });

  it("a record that has mail keeps it; a second run changes nothing", () => {
    const once = migrateMail(records, forwards, { gmail: state });
    const twice = migrateMail(once, forwards, { gmail: () => "none" });
    expect(twice).toEqual(once);
    expect(mailDiff(once, twice, "")).toEqual([]);
  });

  it("the diff shows each change and warns on a forward with no home", () => {
    const out = migrateMail(
      records,
      `${forwards};*=dump@gmail.example;x@gone.example=dump@gmail.example`,
      {
        gmail: state,
      },
    );
    const lines = mailDiff(
      records,
      out,
      `${forwards};*=dump@gmail.example;x@gone.example=dump@gmail.example`,
    );
    expect(lines).toContain(
      "w3@uni.example: inbox: web → outlook-web(outlook@uw), forward(dump@gmail.example)",
    );
    expect(lines).toContain("w@dead.example: (default) → (none)");
    expect(lines).toContain("jin@gmail.example: (default) → gmail-api");
    expect(lines.filter((l) => l.startsWith("warning:"))).toHaveLength(2);
  });
});

describe("mailedPassword", () => {
  const ukg = mail({
    at: plus(60),
    from: "donotreply@saashr.example",
    subject: "Your password has been reset",
    text: "Hi William Jin,  Your account password for Acme Labs has been reset to 4a)Q:7Zp.  Please login to your account.",
  });
  it("takes the password a reset mail holds, drops the sentence's period", () => {
    expect(mailedPassword([ukg], { since: T0, match: ["acme"] })?.password).toBe("4a)Q:7Zp");
  });
  it("skips a mail without the company's word, one before the window, a link-only reset", () => {
    const link = mail({
      at: plus(90),
      subject: "Reset your password",
      text: "Click this link to reset your password https://acme.example/reset/x",
    });
    expect(mailedPassword([ukg], { since: T0, match: ["globex"] })).toBeNull();
    expect(mailedPassword([ukg], { since: plus(3600), match: ["acme"] })).toBeNull();
    expect(mailedPassword([link], { since: T0 })).toBeNull();
  });
  it("a sentence about a new password holds none, and does not hide one further on", () => {
    const says = (text: string) =>
      mailedPassword([mail({ at: plus(60), subject: "Password reset", text })], { since: T0 })
        ?.password ?? null;
    for (const text of [
      "Click below to set a new password for your account.",
      "Pour choisir un new password vous devez cliquer.",
      "Enter your new password twice, then sign in.",
      "To create a new password, https://acme.example/reset?token=Ab12Cd34",
      "Choose a new password https://acme.example/reset?token=Ab12Cd34",
      "Your new password: Continue",
      "Set up a new password self-service style.",
    ])
      expect(says(text), text).toBeNull();
    expect(says("Set a new password for safety. Your temporary password is Kk29-xPq1.")).toBe(
      "Kk29-xPq1",
    );
  });
  it("reads a temporary password line", () => {
    const tmp = mail({
      at: plus(30),
      subject: "Password reset",
      text: "Your temporary password: Zx9-kk2Q\nIt expires in 24 hours.",
    });
    expect(mailedPassword([tmp], { since: T0 })?.password).toBe("Zx9-kk2Q");
  });
});
