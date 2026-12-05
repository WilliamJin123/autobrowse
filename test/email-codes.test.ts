// WA-1572: an address's codes read where its mail lands (designs/2026-12-04-email-codes.md).
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Credential } from "credvault";
import { describe, expect, it } from "vitest";
import {
  type Message,
  messageSource,
  pageWords,
  typedInFile,
  typedInMemory,
} from "../src/auth/codes.js";
import { inboxRoute, parseForwards } from "../src/auth/inbox-route.js";
import { codeAddress, codeSecrets, signupInbox } from "../src/auth/signup.js";

const TOKEN = "GMAIL_REFRESH_TOKEN__DUMP_EXAMPLE_COM";
const env = (n: string) => (n === TOKEN ? "token" : undefined);
const cred = (address: string): Credential => ({
  username: address,
  codesInbox: address,
  recoveryCodes: [],
  passkeys: [],
});
const clock = () => {
  let t = 10_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
};

describe("inboxRoute", () => {
  const forwards = parseForwards("me@uni.example=dump@example.com; *=dump@example.com");
  const o = { env, workspaceDomain: "work.example", forwards };
  it("a named forward first, then the address's own inbox, then *", () => {
    expect(inboxRoute("Me@Uni.example", o)).toEqual({
      read: "dump@example.com",
      to: "me@uni.example",
    });
    expect(inboxRoute("dump@example.com", o)).toEqual({ read: "dump@example.com", to: null });
    expect(inboxRoute("a@work.example", o)).toEqual({ read: "a@work.example", to: null });
    expect(inboxRoute("other@else.example", o)).toEqual({
      read: "dump@example.com",
      to: "other@else.example",
    });
    expect(inboxRoute("other@else.example", { ...o, forwards: new Map() })).toBeNull();
  });
  it("refuses a pair that is not address=inbox", () => {
    expect(() => parseForwards("uni=dump@example.com")).toThrow(/MAIL_FORWARDS/);
    expect(parseForwards("")).toEqual(new Map());
  });
  it("signupInbox counts a forwarded address", () => {
    const base = { env, workspaceDomain: null };
    expect(signupInbox("me@uni.example", base)).toBe(false);
    expect(signupInbox("me@uni.example", { ...base, forwards })).toBe(true);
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

describe("a code from a shared inbox", () => {
  const forwards = parseForwards("me@uni.example=dump@example.com");
  const route = (a: string) => inboxRoute(a, { env, workspaceDomain: null, forwards });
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
  it("reads the forward's inbox, only mail to the address; the page's sender goes first", async () => {
    const asked: Array<{ inbox: string; to?: string }> = [];
    const c = clock();
    const src = messageSource({ kind: "email", reader: dump(asked), route, ...c });
    const since = new Date(0);
    // the Navy Federal page asks: its code, though Uber's is newer
    const navy = await src.get(
      { site: "x", kind: "email", since, prefer: pageWords("Navy Federal Credit Union Careers") },
      cred("me@uni.example"),
    );
    expect(navy).toBe("111111");
    expect(asked[0]).toEqual({ inbox: "dump@example.com", to: "me@uni.example" });
    // no page words: the newest not yet typed
    expect(await src.get({ site: "x", kind: "email", since }, cred("me@uni.example"))).toBe(
      "222222",
    );
  });
  it("any one of the match words picks the mail, case and dots dropped", async () => {
    const src = messageSource({
      kind: "email",
      reader: dump([]),
      route,
      typed: typedInMemory(),
      ...clock(),
    });
    const ask = (hint: string | string[]) =>
      src.get({ site: "x", kind: "email", since: new Date(0), hint }, cred("me@uni.example"));
    // a tenant id the mail never names, then the company: the company picks Navy Federal
    expect(await ask(["fa-exvu-saasfaprod1", "Navy Federal"])).toBe("111111");
    // "U-ber" → "uber": found in no-reply@uber.example
    expect(await ask("U-ber")).toBe("222222");
  });
  it("a requisition number in a newer mail does not beat the code", async () => {
    const asked: Array<{ inbox: string; to?: string }> = [];
    const src = messageSource({
      kind: "email",
      reader: dump(asked, [
        {
          from: "Careers <jobs@navyfederal.example>",
          subject: "Thank you for applying to R27508",
          text: "We got your application for req 20261234.",
          at: new Date(50_000),
        },
      ]),
      route,
      typed: typedInMemory(),
      ...clock(),
    });
    const got = await src.get(
      { site: "x", kind: "email", since: new Date(0) },
      cred("me@uni.example"),
    );
    expect(got).toBe("222222");
  });
  it("one session never types the code another already typed (a file every process shares)", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "codes-")), "codes-typed.json");
    const make = () =>
      messageSource({
        kind: "email",
        reader: dump([]),
        route,
        typed: typedInFile(file),
        timeoutMs: 2_000,
        ...clock(),
      });
    const req = { site: "x", kind: "email" as const, since: new Date(0) };
    expect(await make().get(req, cred("me@uni.example"))).toBe("222222");
    expect(await make().get(req, cred("me@uni.example"))).toBe("111111");
    expect(await make().get(req, cred("me@uni.example"))).toBeNull();
    expect(readFileSync(file, "utf8")).not.toMatch(/111111|222222/); // hashes only
  });
  it("an address nothing reads is not offered, and its code read names the fix", async () => {
    const src = messageSource({ kind: "email", reader: dump([]), route, ...clock() });
    expect(src.offers("email", cred("stranger@else.example"))).toBe(false);
    const read = codeSecrets(src, "stranger@else.example", new Date(0));
    await expect(read("code")).rejects.toThrow(/MAIL_FORWARDS/);
  });
});
