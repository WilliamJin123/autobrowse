// WA-1572, WA-1588: an address's codes read from its mail sources (designs/2026-12-04-email-codes.md).
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Message, pageWords, typedInFile, typedInMemory } from "../src/auth/codes.js";
import { codeAddress, codeSecrets, signupInbox } from "../src/auth/signup.js";
import { MailMiss, mailbox, mailCodeSource } from "../src/mail/mailbox.js";
import { mailSpecs } from "../src/mail/registry.js";
import type { MailSpec } from "../src/mail/source.js";

const TOKEN = "GMAIL_REFRESH_TOKEN__DUMP_EXAMPLE_COM";
const env = (n: string) => (n === TOKEN ? "token" : undefined);
const records = [
  { address: "me@uni.example", mail: [{ via: "forward", inbox: "dump@example.com" }] },
];
const clock = () => {
  let t = 10_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
};

describe("which addresses are read", () => {
  it("signupInbox counts an address with a mail list or a token", () => {
    const base = { env, workspaceDomain: null };
    expect(signupInbox("me@uni.example", base)).toBe(false);
    expect(signupInbox("me@uni.example", { ...base, records })).toBe(true);
    expect(signupInbox("dump@example.com", base)).toBe(true);
    expect(signupInbox("a@work.example", { ...base, workspaceDomain: "work.example" })).toBe(true);
    // `mail: []`: nothing reads it, token or not
    expect(
      signupInbox("dump@example.com", {
        ...base,
        records: [{ address: "dump@example.com", mail: [] }],
      }),
    ).toBe(false);
  });
  it("page words keep a 3-letter name and drop the hosting product's words", () => {
    expect(pageWords("BNY Careers - Candidate Experience", "egup.fa.us2.oraclecloud.com")).toEqual([
      "bny",
      "experience",
      "egup",
      "us2",
    ]);
  });
  it("code@<address> names the address", () => {
    expect(codeAddress("code@Me@Uni.example")).toBe("me@uni.example");
    expect(codeAddress("code")).toBeNull();
    expect(codeAddress("github.code")).toBeNull();
  });
});

describe("a code from a shared inbox (a forward)", () => {
  /** The dump inbox: two applies' codes landed after `since`; the reader honours `to`. */
  const dump = (asked: Array<{ inbox: string; to?: string }>, extra: Message[] = []) => ({
    recent: async (inbox: string, _since: Date, o?: { to?: string }) => {
      asked.push({ inbox, ...(o?.to ? { to: o.to } : {}) });
      const all: Array<Message & { to: string }> = [
        {
          from: "Navy Federal Careers <noreply@hr.navyfederal.example>",
          subject: "Confirm your identity",
          text: "You must confirm your identity using the one-time pass code : 111111",
          at: new Date(20_000),
          to: "me@uni.example",
        },
        {
          from: "Uber Talent <no-reply@uber.example>",
          subject: "Confirm your identity",
          text: "Please confirm your identity using this one-time pass code: 222222",
          at: new Date(30_000),
          to: "me@uni.example",
        },
        {
          from: "Someone <a@b.example>",
          subject: "Your code",
          text: "code: 999999",
          at: new Date(40_000),
          to: "dump@example.com",
        },
        ...extra.map((m) => ({ ...m, to: "me@uni.example" })),
      ];
      return all.filter((m) => !o?.to || m.to === o.to);
    },
  });
  const boxOf = (
    reader: ReturnType<typeof dump>,
    spent = typedInMemory(),
    list: readonly { address: string; mail?: MailSpec[] }[] = records,
  ) =>
    mailbox({
      specs: (a) => mailSpecs(a, list, { env, workspaceDomain: null }),
      context: (address) => ({ address, gmail: reader }),
      spent,
      ...clock(),
    });
  const since = new Date(15_000);

  it("reads the forward's inbox, only mail to the address; the page's sender goes first", async () => {
    const asked: Array<{ inbox: string; to?: string }> = [];
    const box = boxOf(dump(asked));
    // the Navy Federal page asks: its code, though Uber's is newer
    expect(
      await box.code("me@uni.example", {
        since,
        prefer: pageWords("Navy Federal Credit Union Careers"),
      }),
    ).toBe("111111");
    expect(asked[0]).toEqual({ inbox: "dump@example.com", to: "me@uni.example" });
    // no page words: the newest not yet typed
    expect(await box.code("me@uni.example", { since })).toBe("222222");
  });
  it("the page's mail comes late: a stranger's code waits 45 s, then goes", async () => {
    const stranger = {
      from: "Oracle <no-reply@oracle.example>",
      subject: "Confirm your identity",
      text: "one-time pass code: 333333",
      at: new Date(20_000),
    };
    const pega = {
      from: "Pega <noreply@et.pega.example>",
      subject: "Your Pega Access Code",
      text: "code: 444444",
      at: new Date(50_000),
    };
    const run = (lateAt: number) => {
      const t = clock();
      const reader = {
        name: "gmail",
        recent: async () => (t.now() >= lateAt ? [stranger, pega] : [stranger]),
      };
      const start = t.now();
      return mailbox({
        specs: (a) => mailSpecs(a, records, { env, workspaceDomain: null }),
        context: (address) => ({ address, gmail: reader as never }),
        spent: typedInMemory(),
        ...t,
      })
        .code("me@uni.example", { since, prefer: ["pega"] })
        .then((code) => ({ code, ms: t.now() - start }));
    };
    expect((await run(clock().now() + 30_000)).code).toBe("444444");
    const never = await run(Number.POSITIVE_INFINITY);
    expect(never.code).toBe("333333");
    expect(never.ms).toBeGreaterThanOrEqual(45_000);
  });
  it("any one of the match words picks the mail, case and dots dropped", async () => {
    const box = boxOf(dump([]));
    // a tenant id the mail never names, then the company: the company picks Navy Federal
    expect(
      await box.code("me@uni.example", { since, match: ["fa-exvu-saasfaprod1", "Navy Federal"] }),
    ).toBe("111111");
    // "U-ber" → "uber": found in no-reply@uber.example
    expect(await box.code("me@uni.example", { since, match: "U-ber" })).toBe("222222");
  });
  it("a requisition number in a newer mail does not beat the code", async () => {
    const box = boxOf(
      dump(
        [],
        [
          {
            from: "Careers <jobs@navyfederal.example>",
            subject: "Thank you for applying to R27508",
            text: "We got your application for req 20261234.",
            at: new Date(50_000),
          },
        ],
      ),
    );
    expect(await box.code("me@uni.example", { since })).toBe("222222");
  });
  it("one session never types the code another already typed (a file every process shares)", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "codes-")), "codes-typed.json");
    const make = () => boxOf(dump([]), typedInFile(file));
    const q = { since, timeoutMs: 2_000 };
    expect(await make().code("me@uni.example", q)).toBe("222222");
    expect(await make().code("me@uni.example", q)).toBe("111111");
    await expect(make().code("me@uni.example", q)).rejects.toBeInstanceOf(MailMiss);
    expect(readFileSync(file, "utf8")).not.toMatch(/111111|222222/); // hashes only
  });
  it("an address nothing reads is not offered, and its code read names the fix", async () => {
    const src = mailCodeSource(boxOf(dump([])));
    const cred = { username: "stranger@else.example", recoveryCodes: [], passkeys: [] };
    expect(src.offers("email", cred)).toBe(false);
    expect(src.offers("sms", { ...cred, username: "me@uni.example" })).toBe(false);
    expect(src.offers("email", { ...cred, username: "me@uni.example" })).toBe(true);
    const read = codeSecrets(src, "stranger@else.example", new Date(0));
    await expect(read("code")).rejects.toThrow(/no mail source reads it.*--mail forward/);
  });
  it("a sign-in's code source: a miss is null, with the report logged", async () => {
    const src = mailCodeSource(boxOf(dump([])));
    const cred = { username: "me@uni.example", recoveryCodes: [], passkeys: [] };
    const req = { site: "x", kind: "email" as const, since, hint: "acme" };
    const warn = console.warn;
    const said: string[] = [];
    console.warn = (m: string) => said.push(m);
    try {
      expect(await src.get(req, cred)).toBeNull();
    } finally {
      console.warn = warn;
    }
    expect(said[0]).toMatch(/no code for me@uni\.example.*match: acme/);
  });
});
