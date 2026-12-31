import { execFile } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Credential, CredentialStore } from "credvault";
import { afterEach, describe, expect, it, vi } from "vitest";
import { already, markBanned, markLimited, markReached } from "../src/browser/attempt.js";
import { linkedinCompanyJobs, linkedinConnect } from "../src/browser/flows/linkedin-reach.js";
import { xProfile, xSearch } from "../src/browser/flows/x-read.js";
import { httpClient } from "../src/clients/http.js";
import { memorySink } from "../src/deps/sink.js";
import { fingerprint, memorySpent } from "../src/reach/key-ring.js";
import { usernameOf } from "../src/sites/account-policy.js";
import { fileCaps, memoryCaps } from "../src/sites/caps.js";
import { linkedin, SiteError, siteFacade, web, x } from "../src/sites/index.js";
import { fileLimits } from "../src/sites/limits.js";
import { fakeBrowser, fakeFetch } from "./fakes.js";

const noon = Date.UTC(2026, 8, 29, 12);

describe("daily caps", () => {
  it("takes all of a call's buckets or none, per account, and says when the day turns", () => {
    let t = noon;
    const caps = memoryCaps(() => t);
    const limits = { profile: 2, company: 1 };
    expect(caps.take("linkedin", "A@x.com", { profile: 1, company: 1 }, limits).ok).toBe(true);
    // The company bucket is full, so the profile it would also take stays free.
    expect(caps.take("linkedin", "a@x.com", { profile: 1, company: 1 }, limits)).toEqual({
      ok: false,
      bucket: "company",
      used: 1,
      cap: 1,
      retryAfter: 12 * 3600,
    });
    expect(caps.take("linkedin", "a@x.com", { profile: 1 }, limits).ok).toBe(true);
    expect(caps.take("linkedin", "a@x.com", { profile: 1 }, limits).ok).toBe(false);
    // Another account's reads never spend this one's.
    expect(caps.take("linkedin", "b@x.com", { profile: 2 }, limits).ok).toBe(true);
    expect(caps.today()["linkedin|a@x.com|profile"]).toBe(2);
    t += 12 * 3600 * 1000;
    expect(caps.take("linkedin", "a@x.com", { profile: 2 }, limits).ok).toBe(true);
  });
});

describe("the caps file, shared by processes", () => {
  const fileIn = () => join(mkdtempSync(join(tmpdir(), "caps-lock-")), "caps.json");

  it("processes taking at once lose no count and never pass the cap", async () => {
    const file = fileIn();
    const child = () =>
      promisify(execFile)(process.execPath, [
        "--import",
        "tsx",
        join(import.meta.dirname, "fixtures/caps-taker.ts"),
        file,
      ]).then((r) => Number(r.stdout));
    const got = await Promise.all([child(), child(), child()]);
    expect(got.reduce((a, b) => a + b, 0)).toBe(500);
    expect(fileCaps(file).today()["linkedin|a@x.com|invite"]).toBe(500);
  }, 60_000);

  it("a lock that stays taken refuses the act; what settles a call after it leaves the count", () => {
    const file = fileIn();
    const caps = fileCaps(file);
    const use = { invite: 1 };
    expect(caps.take("linkedin", "a@x.com", use, { invite: 5 }).ok).toBe(true);
    const lock = `${file}.lock`;
    mkdirSync(lock);
    // another process holds it, and its lock never looks old
    const later = new Date(Date.now() + 3_600_000);
    utimesSync(lock, later, later);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => caps.take("linkedin", "a@x.com", use, { invite: 5 })).toThrow(/still locked/);
    caps.giveBack("linkedin", "a@x.com", use);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    expect(caps.today()["linkedin|a@x.com|invite"]).toBe(1);
    expect(existsSync(lock)).toBe(true);
  }, 30_000);
});

const cred = (username: string) =>
  ({ username, password: "x", recoveryCodes: [], passkeys: [] }) as unknown as Credential;
const store = (rows: Record<string, Credential>): CredentialStore => ({
  get: async (name) => rows[name] ?? null,
  put: async () => {},
  list: async () => Object.keys(rows),
});

describe("a named account", () => {
  it("is its credential's address, only for the site's own credentials", async () => {
    const s = store({ "linkedin@research": cred("r@x.com"), google: cred("g@x.com") });
    expect(await usernameOf(s, "linkedin", "LinkedIn@Research")).toBe("r@x.com");
    expect(await usernameOf(s, "linkedin", "google")).toBeNull();
    expect(await usernameOf(s, "linkedin", "linkedin@nobody")).toBeNull();
  });

  it("a call that never reaches the site leaves its pace place to the next one", async () => {
    let busy = true;
    const browser = fakeBrowser([]);
    browser.on(linkedinCompanyJobs, async () => {
      if (busy) throw new Error("browser down");
      return { companyId: "1", jobs: [] };
    });
    const sites = siteFacade([{ ...linkedin, pace: { gapMs: 60_000, maxWaitMs: 90_000 } }], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
      caps: memoryCaps(
        () => noon,
        () => 0,
      ),
      sleep: async () => {},
      accountOf: async () => null,
    });
    const jobs = () => sites.call("linkedin", "GET", "/company/stripe/jobs", {}, "r@x.com");
    for (let i = 0; i < 4; i++) await expect(jobs()).rejects.toThrow("browser down");
    busy = false;
    await expect(jobs()).resolves.toMatchObject({ companyId: "1" });
  });

  it("a call its cap refuses leaves its pace place to the next one", async () => {
    const browser = fakeBrowser([]);
    browser.on(linkedinCompanyJobs, async () => ({ companyId: "1", jobs: [] }));
    const sites = siteFacade(
      [{ ...linkedin, caps: { company: 0 }, pace: { gapMs: 60_000, maxWaitMs: 90_000 } }],
      {
        http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
        env: () => undefined,
        sink: memorySink(),
        runner: browser,
        flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
        caps: memoryCaps(
          () => noon,
          () => 0,
        ),
        accountOf: async () => null,
      },
    );
    for (let i = 0; i < 4; i++)
      await expect(
        sites.call("linkedin", "GET", "/company/stripe/jobs", {}, "r@x.com"),
      ).rejects.toThrow("cap 0");
  });

  it("over its cap answers 429 with retryAfter and never runs the flow", async () => {
    const calls: string[] = [];
    const browser = fakeBrowser(calls);
    browser.on(linkedinCompanyJobs, async (i) => {
      calls.push(`jobs ${i.company}`);
      return { companyId: "1", jobs: [] };
    });
    const caps = memoryCaps(() => noon);
    // Unpaced, so forty calls at one frozen instant all get a slot.
    const sites = siteFacade([{ ...linkedin, pace: { gapMs: 0 } }], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
      caps,
      accountOf: async (_site, name) => (name === "linkedin@research" ? "r@x.com" : null),
    });
    for (let i = 0; i < 40; i++)
      await sites.call("linkedin", "GET", "/company/stripe/jobs", {}, "linkedin@research");
    expect(caps.today()["linkedin|r@x.com|company"]).toBe(40);
    const err = await sites
      .call("linkedin", "GET", "/company/stripe/jobs", {}, "linkedin@research")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SiteError);
    expect(err).toMatchObject({ status: 429, retryAfter: 12 * 3600 });
    expect(calls.filter((c) => c.startsWith("jobs"))).toHaveLength(40);
  });

  it("the person's own account reads under its own lower caps; a work account keeps the site's", async () => {
    const browser = fakeBrowser([]);
    browser.on(linkedinCompanyJobs, async () => ({ companyId: "1", jobs: [] }));
    const caps = memoryCaps(() => noon);
    const sites = siteFacade(
      [{ ...linkedin, pace: { gapMs: 0 }, accountCaps: { linkedin: { company: 2 } } }],
      {
        http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
        env: () => undefined,
        sink: memorySink(),
        runner: browser,
        flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
        caps,
        accountOf: async (_site, name) =>
          ({ linkedin: "Me@x.com", "linkedin@research": "r@x.com" })[name] ?? null,
      },
    );
    const jobs = (who: string) => sites.call("linkedin", "GET", "/company/stripe/jobs", {}, who);
    // Named by credential or by address, it is the same account and the same two reads.
    await jobs("linkedin");
    await jobs("me@x.com");
    await expect(jobs("linkedin")).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < 3; i++) await jobs("linkedin@research");
    expect(caps.today()["linkedin|r@x.com|company"]).toBe(3);
  });

  it("William's own LinkedIn and the alt are off in code (2026-11-04): research runs as linkedin@wren", () => {
    // his own: one read a day of his saved posts (WA-1360.2, 11-12), nothing else
    const open: Record<string, Record<string, number>> = {
      linkedin: { saved: 1, total: 1 },
      "linkedin@alt": {},
    };
    for (const acct of ["linkedin", "linkedin@alt"] as const) {
      const caps = linkedin.accountCaps?.[acct] ?? {};
      for (const [kind, n] of Object.entries(caps))
        expect([kind, n]).toEqual([kind, open[acct]?.[kind] ?? 0]);
      // every kind the site meters, so none falls through to the site's cap
      for (const kind of Object.keys(linkedin.caps ?? {}))
        expect(caps).toHaveProperty(kind, open[acct]?.[kind] ?? 0);
    }
    expect(linkedin.caps).toMatchObject({ company: 40 });
    expect(linkedin.caps).not.toHaveProperty("total");
  });

  it("an account with a total reads that many a day across kinds; one without has none", async () => {
    const browser = fakeBrowser([]);
    browser.on(linkedinCompanyJobs, async () => ({ companyId: "1", jobs: [] }));
    const caps = memoryCaps(() => noon);
    const personal = { company: 10, profile: 20, total: 20 };
    const sites = siteFacade(
      [{ ...linkedin, pace: { gapMs: 0 }, accountCaps: { linkedin: personal } }],
      {
        http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
        env: () => undefined,
        sink: memorySink(),
        runner: browser,
        flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
        caps,
        accountOf: async (_site, name) =>
          ({ linkedin: "me@x.com", "linkedin@wren": "w@x.com" })[name] ?? null,
      },
    );
    const jobs = (who: string) => sites.call("linkedin", "GET", "/company/stripe/jobs", {}, who);
    // Company is 10 a day on its own; the total of 20 is shared with every other kind.
    for (let i = 0; i < 10; i++) await jobs("linkedin");
    expect(caps.today()["linkedin|me@x.com|total"]).toBe(10);
    await expect(jobs("linkedin")).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < 12; i++) await jobs("linkedin@wren");
    expect(caps.today()["linkedin|w@x.com|total"]).toBe(12);
    expect(
      caps.take("linkedin", "me@x.com", { profile: 10, total: 10 }, { profile: 20, total: 20 }).ok,
    ).toBe(true);
    expect(
      caps.take("linkedin", "me@x.com", { profile: 1, total: 1 }, { profile: 20, total: 20 }),
    ).toMatchObject({ ok: false, bucket: "total", used: 20, cap: 20 });
  });
});

describe("limits.json", () => {
  it("sets an account's caps over the code's; a change holds from the next call; a bad file keeps the last good", async () => {
    const browser = fakeBrowser([]);
    browser.on(linkedinCompanyJobs, async () => ({ companyId: "1", jobs: [] }));
    const limits = fileLimits(join(mkdtempSync(join(tmpdir(), "limits-")), "limits.json"));
    limits.write({
      linkedin: { accounts: { linkedin: { company: 15 } }, pace: { gapMs: 0, jitterMs: 0 } },
    });
    const site = { ...linkedin, accountCaps: { linkedin: { profile: 20, company: 10 } } };
    const sites = siteFacade([site], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
      caps: memoryCaps(() => noon),
      limits,
      accountOf: async (_site, name) => ({ linkedin: "me@x.com" })[name] ?? null,
    });
    const jobs = () => sites.call("linkedin", "GET", "/company/stripe/jobs", {}, "linkedin");
    // The account's company cap is 10 in code, 15 in the file.
    for (let i = 0; i < 15; i++) await jobs();
    await expect(jobs()).rejects.toMatchObject({ status: 429 });
    const [row] = sites.limits("linkedin");
    expect(row?.accountCaps?.linkedin?.company).toBe(15);
    expect(row?.accountCaps?.linkedin?.profile).toBe(20);
    expect(row?.caps?.connect).toBe(linkedin.caps?.connect);
    expect(row?.pace).toEqual({ ...linkedin.pace, gapMs: 0, jitterMs: 0 });
    expect(row?.set).toEqual({
      accounts: { linkedin: { company: 15 } },
      pace: { gapMs: 0, jitterMs: 0 },
    });
    // A new mtime: the file is read again.
    await new Promise((r) => setTimeout(r, 5));
    limits.write({
      linkedin: { accounts: { linkedin: { company: 16 } }, pace: { gapMs: 0, jitterMs: 0 } },
    });
    await jobs();
    await expect(jobs()).rejects.toMatchObject({ status: 429 });
    await new Promise((r) => setTimeout(r, 5));
    writeFileSync(limits.path, "{ not json");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(limits.read().linkedin?.accounts?.linkedin?.company).toBe(16);
    expect(err).toHaveBeenCalledOnce();
    err.mockRestore();
    expect(() => limits.write({ linkedin: { caps: { connect: -1 } } })).toThrow();
  });

  it("matches a named credential exactly, and two names on one address fail loudly", async () => {
    const browser = fakeBrowser([]);
    browser.on(linkedinCompanyJobs, async () => ({ companyId: "1", jobs: [] }));
    const make = (addr: Record<string, string>) =>
      siteFacade(
        [
          {
            ...linkedin,
            pace: { gapMs: 0 },
            accountCaps: { linkedin: { company: 0 }, "linkedin@wren": { company: 5 } },
          },
        ],
        {
          http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
          env: () => undefined,
          sink: memorySink(),
          runner: browser,
          flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
          caps: memoryCaps(() => noon),
          accountOf: async (_site, name) => addr[name] ?? null,
        },
      );
    const jobs = (sites: ReturnType<typeof make>, who: string) =>
      sites.call("linkedin", "GET", "/company/stripe/jobs", {}, who);
    // One address under both names: the name the caller gave picks the caps.
    const shared = make({ linkedin: "w@x.com", "linkedin@wren": "w@x.com" });
    await expect(jobs(shared, "linkedin@wren")).resolves.toBeDefined();
    await expect(jobs(shared, "linkedin")).rejects.toMatchObject({ status: 429 });
    // Picked by address alone (no credential name given), the pair cannot be told apart.
    await expect(jobs(shared, "w@x.com")).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining("linkedin, linkedin@wren"),
    });
    const apart = make({ linkedin: "me@x.com", "linkedin@wren": "w@x.com" });
    await expect(jobs(apart, "w@x.com")).resolves.toBeDefined();
  });

  it("a send's verify read spends the verify bucket, never the route's", async () => {
    const browser = fakeBrowser([]);
    browser.on(linkedinCompanyJobs, async () => ({ companyId: "1", jobs: [] }));
    const caps = memoryCaps(() => noon);
    const sites = siteFacade(
      [{ ...linkedin, pace: { gapMs: 0 }, caps: { company: 1, verify: 2 }, accountCaps: {} }],
      {
        http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
        env: () => undefined,
        sink: memorySink(),
        runner: browser,
        flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
        caps,
        accountOf: async () => "w@x.com",
      },
    );
    const jobs = (verify: boolean) =>
      sites.call("linkedin", "GET", "/company/stripe/jobs", {}, "linkedin@wren", { verify });
    await jobs(false);
    await jobs(true);
    await jobs(true);
    await expect(jobs(true)).rejects.toMatchObject({ status: 429, message: /verify/ });
    expect(caps.today()["linkedin|w@x.com|company"]).toBe(1);
    expect(caps.today()["linkedin|w@x.com|verify"]).toBe(2);
  });
});

describe("the exa budget on web", () => {
  afterEach(() => vi.unstubAllGlobals());
  const PAGE =
    "# Avery Quinlan\n\nRecruiter at Northwind\n\n## Experience\n\n### Recruiter - Northwind (Current)";
  const facade = (caps: ReturnType<typeof memoryCaps>) => {
    vi.stubGlobal(
      "fetch",
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith("/contents")
              ? { results: [{ text: PAGE }], statuses: [{ status: "success", source: "cached" }] }
              : { results: [{ url: "https://www.linkedin.com/in/avery", text: PAGE }] },
          ),
        ),
    );
    return siteFacade([web], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: (n) => (n === "EXA_API_KEY" ? "k" : undefined),
      sink: memorySink(),
      runner: fakeBrowser([]),
      flow: () => null,
      caps,
    });
  };

  it("meters mills: a cache read 1, a people or company search 7; a bad URL spends none", async () => {
    const caps = memoryCaps(() => noon);
    const sites = facade(caps);
    const url = "https://www.linkedin.com/in/avery";
    expect(await sites.call("web", "GET", "/linkedin/profile", { url })).toMatchObject({
      name: "Avery Quinlan",
      vanity: "avery",
    });
    await sites.call("web", "GET", "/people", { q: "recruiters at Northwind" });
    await expect(
      sites.call("web", "GET", "/linkedin/company", { url: "https://acme.com/about" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(caps.today()["web|web|exa"]).toBe(8);
  });

  it("a firm search is 7 mills whatever n, and n over 25 is refused unspent", async () => {
    const caps = memoryCaps(() => noon);
    const sites = facade(caps);
    const out = await sites.call<{ results: unknown[] }>("web", "GET", "/exa/companies", {
      q: "staffing agency in Austin",
      n: 25,
    });
    expect(out.results).toHaveLength(1);
    await expect(
      sites.call("web", "GET", "/exa/companies", { q: "x", n: 26 }),
    ).rejects.toMatchObject({ status: 400 });
    expect(caps.today()["web|web|exa"]).toBe(7);
  });

  it("the cap is 330 per live key: a second key doubles it, a spent one does not count", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ results: [] })));
    const caps = memoryCaps(() => noon);
    caps.take("web", "web", { exa: 400 }, { exa: 1000 });
    const spent = memorySpent();
    const keys: Record<string, string> = {
      NUM_EXA: "2",
      EXA_API_KEY_1: "synthetic-a",
      EXA_API_KEY_2: "synthetic-b",
    };
    const sites = siteFacade([web], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: (n) => keys[n],
      sink: memorySink(),
      runner: fakeBrowser([]),
      flow: () => null,
      caps,
      spent,
      now: () => noon,
    });
    await sites.call("web", "GET", "/people", { q: "q" });
    spent.mark(fingerprint("synthetic-b"), noon + 1000);
    await expect(sites.call("web", "GET", "/people", { q: "q" })).rejects.toMatchObject({
      status: 429,
    });
  });

  it("past 330 mills a day the call is refused, never sent", async () => {
    const caps = memoryCaps(() => noon);
    caps.take("web", "web", { exa: 325 }, { exa: 330 });
    const sites = facade(caps);
    await expect(sites.call("web", "GET", "/people", { q: "q" })).rejects.toMatchObject({
      status: 429,
    });
    expect(caps.today()["web|web|exa"]).toBe(325);
  });
});

describe("web and x reads", () => {
  it("web needs no key: authed, its api routes on the api leg, input checked", async () => {
    const sites = siteFacade([web], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: fakeBrowser([]),
      flow: () => null,
    });
    const row = await sites.status("web");
    expect(row.authed).toBe(true);
    expect(row.routes.map((r) => [r.path, r.via])).toEqual([
      ["/search", "api"],
      ["/people", "api"],
      ["/companies", "api"],
      ["/exa/companies", "api"],
      ["/linkedin/profile", "api"],
      ["/linkedin/company", "api"],
      ["/linkedin/posts", "api"],
      ["/read", "api"],
      ["/fetch", "api"],
      ["/brand", "api"],
      ["/google", "none"], // a browser leg; this fake runner has no flows
      ["/place", "none"],
      ["/place/reviews", "none"],
      ["/proof/shot", "none"],
    ]);
    await expect(sites.call("web", "GET", "/search", {})).rejects.toMatchObject({ status: 400 });
  });

  it("x reads go to the signed-in page even with a token, so they never pay", async () => {
    const api = fakeFetch(() => {
      throw new Error("the API was called");
    });
    const browser = fakeBrowser([]);
    browser.on(xProfile, async ({ username }) => ({
      data: {
        id: "9",
        username,
        name: "Wren",
        public_metrics: { followers_count: 1, following_count: 2, tweet_count: 3 },
      },
    }));
    const sites = siteFacade([x], {
      http: httpClient({ fetch: api.fetch }),
      env: (n) => (n === "X_ACCESS_TOKEN" ? "tok" : undefined),
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "x/profile" ? (xProfile as never) : null),
    });
    const row = (await sites.status("x")).routes.find((r) => r.path.includes("by/username"));
    expect(row?.via).toBe("browser");
    expect(await sites.call("x", "GET", "/2/users/by/username/wren_ai", {})).toMatchObject({
      data: { id: "9", username: "wren_ai" },
    });
    expect(api.calls).toHaveLength(0);
    await expect(
      sites.call("x", "GET", "/2/users/by/username/not a name", {}),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("pace", () => {
  it("books one slot per account a gap plus jitter apart, and refuses past the longest wait", () => {
    let t = noon;
    const caps = memoryCaps(
      () => t,
      () => 0.5,
    );
    const pace = { gapMs: 5_000, jitterMs: 10_000, maxWaitMs: 20_000 };
    expect(caps.slot("x", "A@x.com", pace)).toMatchObject({ ok: true, waitMs: 0 });
    // Next slot is 5s + half of 10s after the first.
    expect(caps.slot("x", "a@x.com", pace)).toMatchObject({ ok: true, waitMs: 10_000 });
    expect(caps.slot("x", "a@x.com", pace)).toMatchObject({ ok: true, waitMs: 20_000 });
    expect(caps.slot("x", "a@x.com", pace)).toEqual({ ok: false, waitMs: 30_000, retryAfter: 30 });
    // Another account, and the same account on another site, have their own slots.
    expect(caps.slot("x", "b@x.com", pace).waitMs).toBe(0);
    expect(caps.slot("linkedin", "a@x.com", pace).waitMs).toBe(0);
    // A booked slot outlives the day turning.
    t = Date.UTC(2026, 8, 29, 23, 59, 59);
    const late = caps.slot("x", "c@x.com", pace);
    expect(late.waitMs).toBe(0);
    t += 1_000;
    expect(caps.slot("x", "c@x.com", pace)).toMatchObject({ ok: true, waitMs: 9_000 });
  });

  it("the facade waits for the slot before the browser runs, and 429s a long queue", async () => {
    const order: string[] = [];
    const browser = fakeBrowser([]);
    browser.on(xSearch, async () => {
      order.push("run");
      return { data: [], meta: { result_count: 0 } };
    });
    const sites = siteFacade([{ ...x, pace: { gapMs: 60_000, maxWaitMs: 90_000 } }], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "x/search" ? (xSearch as never) : null),
      caps: memoryCaps(() => noon),
      sleep: async (ms) => {
        order.push(`sleep ${ms}`);
      },
    });
    const search = () => sites.call("x", "GET", "/2/tweets/search/recent", { query: "wren" });
    await search();
    await search();
    expect(order).toEqual(["run", "sleep 60000", "run"]);
    // The next slot is two minutes out: past the longest wait, so a 429 and nothing runs.
    const err = await search().catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 429, retryAfter: 120 });
    expect(order).toHaveLength(3);
    expect(String((err as Error).message)).toMatch(/retry after \d+s/);
  });
});

describe("an API leg over its day", () => {
  it("waits for its pace slot before the browser runs instead", async () => {
    const order: string[] = [];
    const browser = fakeBrowser([]);
    browser.on(xSearch, async () => {
      order.push("run");
      return { data: [], meta: { result_count: 0 } };
    });
    const read = x.routes.find((r) => r.path === "/2/tweets/search/recent");
    if (!read) throw new Error("no search route");
    const { prefer: _, standing: __, ...apiFirst } = read;
    const site = {
      ...x,
      auth: { token: "X_TEST_TOKEN" },
      pace: { gapMs: 60_000, maxWaitMs: 90_000 },
      routes: [apiFirst],
    };
    const caps = memoryCaps(
      () => noon,
      () => 0,
    );
    // An earlier call holds the current place.
    caps.slot("x", "x", site.pace);
    const sites = siteFacade([site], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 429 })).fetch, retries: 0 }),
      env: (n) => (n === "X_TEST_TOKEN" ? "t" : undefined),
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "x/search" ? (xSearch as never) : null),
      caps,
      sleep: async (ms) => {
        order.push(`sleep ${ms}`);
      },
    });
    await sites.call("x", "GET", "/2/tweets/search/recent", { query: "wren" });
    expect(order).toEqual(["sleep 60000", "run"]);
  });
});

describe("who spent a cap", () => {
  const facade = (caps: ReturnType<typeof memoryCaps>, calls: string[], fail = false) => {
    const browser = fakeBrowser(calls);
    browser.on(linkedinCompanyJobs, async (i) => {
      calls.push(`jobs ${i.company}`);
      // the page loaded, then broke: the site saw the read
      markReached();
      if (fail) throw new Error("page changed");
      return { companyId: "1", jobs: [] };
    });
    const site = { ...linkedin, pace: { gapMs: 0 }, accountCaps: { linkedin: { company: 10 } } };
    return siteFacade([site], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "linkedin/company-jobs" ? (linkedinCompanyJobs as never) : null),
      caps,
      now: () => noon,
      accountOf: async (_site, name) =>
        name === "linkedin@research" ? "r@x.com" : name === "linkedin" ? "w@x.com" : null,
    });
  };

  it("an account past its 10 company reads: a 429 that spends nothing and runs nothing", async () => {
    const calls: string[] = [];
    const caps = memoryCaps(() => noon);
    const sites = facade(caps, calls);
    const read = () =>
      sites.call("linkedin", "GET", "/company/stripe/jobs", {}, "linkedin", {
        caller: "wren:demo",
      });
    for (let i = 0; i < 10; i++) await read();
    calls.length = 0;
    const err = await read().catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 429 });
    expect(calls).toEqual([]);
    expect(caps.today()).toMatchObject({ "linkedin|w@x.com|company": 10 });
    expect(caps.calls().at(-1)).toMatchObject({
      account: "w@x.com",
      caller: "wren:demo",
      outcome: "capped",
      bucket: "company",
    });
  });

  it("notes each metered call with its caller, route template and outcome", async () => {
    const caps = memoryCaps(() => noon);
    await facade(caps, []).call(
      "linkedin",
      "GET",
      "/company/stripe/jobs",
      {},
      "linkedin@research",
      {
        caller: "wren:research",
        invocation: "inv_1",
      },
    );
    await facade(caps, [], true)
      .call("linkedin", "GET", "/company/acme/jobs", {}, "linkedin@research")
      .catch(() => null);
    const rows = caps.calls("2026-09-29");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      at: new Date(noon).toISOString(),
      site: "linkedin",
      account: "r@x.com",
      route: "GET /company/{company}/jobs",
      use: { company: 1, total: 1 },
      caller: "wren:research",
      invocation: "inv_1",
      outcome: "ok",
    });
    // The path a company or person is named in never lands in the ledger.
    expect(JSON.stringify(rows)).not.toMatch(/stripe|acme/);
    expect(rows[1]).toMatchObject({ caller: null, outcome: "failed" });
    const report = facade(caps, []).caps(undefined, "linkedin");
    // the failure reached the site: a try, not a use
    expect(report).toMatchObject({
      day: "2026-09-29",
      used: { "linkedin|r@x.com|company": 1 },
      tried: { "linkedin|r@x.com|company": 2 },
    });
    expect(report.calls).toHaveLength(2);
    expect(facade(caps, []).caps("2026-09-28").calls).toEqual([]);
  });

  it("a failed metered read is a terminal 502: a durable retry would spend a try each time", async () => {
    const caps = memoryCaps(() => noon);
    const err = await facade(caps, [], true)
      .call("linkedin", "GET", "/company/acme/jobs", {}, "linkedin@research")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SiteError);
    expect(err).toMatchObject({ status: 502 });
    expect((err as Error).message).toMatch(
      /GET \/company\/\{company\}\/jobs failed after spending a try/,
    );
    expect(caps.today()).toEqual({ "linkedin|r@x.com|company": 0, "linkedin|r@x.com|total": 0 });
    expect(caps.tried()).toEqual({ "linkedin|r@x.com|company": 1, "linkedin|r@x.com|total": 1 });
    expect(caps.calls().at(-1)).toMatchObject({ outcome: "failed", spent: true });
  });
});

describe("a call that went through, and an API's own 429", () => {
  const page = "urn:li:organization:42";
  const input = {
    author: page,
    commentary: "words",
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED" },
    lifecycleState: "PUBLISHED",
  };
  const at = (status: number, caps: ReturnType<typeof memoryCaps>) => {
    const route = linkedin.routes.find((r) => r.method === "POST" && r.path === "/rest/posts");
    if (!route) throw new Error("no post route");
    const { browser: _, needs: __, ...api } = route;
    const used = { ...api, used: () => ({ publish: 0 }) };
    return siteFacade([{ ...linkedin, routes: [used as never] }], {
      http: httpClient({ fetch: fakeFetch(() => ({ status, body: {} })).fetch, attempts: 1 }),
      env: (n) => (n === "LINKEDIN_ACCESS_TOKEN" ? "t" : undefined),
      sink: memorySink(),
      runner: fakeBrowser([]),
      flow: () => null,
      caps,
      now: () => noon,
    });
  };

  it("answers as sent when the caps file cannot be settled after it; the stricter count stays", async () => {
    const caps = memoryCaps(() => noon);
    let takes = 0;
    const busy = {
      ...caps,
      take: (...a: Parameters<typeof caps.take>) => {
        if (++takes > 1) throw new Error("caps.json is still locked");
        return caps.take(...a);
      },
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(at(201, busy).call("linkedin", "POST", "/rest/posts", input)).resolves.toEqual({
      id: "",
    });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    expect(caps.today()["linkedin|linkedin|publish"]).toBe(1);
    expect(caps.calls().map((c) => c.outcome)).toEqual(["ok"]);
  });

  it("a 429 stays a 429 with the seconds its route is paused; a 500 is still unclear", async () => {
    const post = (status: number) =>
      at(
        status,
        memoryCaps(() => noon),
      )
        .call("linkedin", "POST", "/rest/posts", input)
        .catch((e: unknown) => e);
    const err = await post(429);
    expect(err).toBeInstanceOf(SiteError);
    expect(err).toMatchObject({ status: 429, retryAfter: 900, code: "rate_limited" });
    expect((err as Error).message).toMatch(/HTTP 429.*; retry after 900s$/);
    expect(await post(500)).toMatchObject({ status: 502 });
  });
});

describe("tries over a cap", () => {
  it("failures that reached the site spend the buffer, not the cap; a broken flow still stops", () => {
    const caps = memoryCaps(() => noon);
    const take = () => caps.take("instagram", "w@x.com", { follow: 1 }, { follow: 4 }, 0.25);
    // ceiling 4 + 1: five failed tries, then refused, with no follow done
    for (let i = 0; i < 5; i++) {
      expect(take().ok).toBe(true);
      caps.giveBack("instagram", "w@x.com", { follow: 1 }, true);
    }
    expect(take()).toMatchObject({ ok: false, tries: true, used: 5, cap: 5 });
    expect(caps.today()).toEqual({ "instagram|w@x.com|follow": 0 });
    expect(caps.tried()).toEqual({ "instagram|w@x.com|follow": 5 });
  });

  it("a cap of 0 has no buffer; a call that never reached the site spends neither count", () => {
    const caps = memoryCaps(() => noon);
    expect(caps.take("x", "a", { follow: 1 }, { follow: 0 }, 0.5).ok).toBe(false);
    for (let i = 0; i < 10; i++) {
      expect(caps.take("x", "a", { like: 1 }, { like: 2 }, 0.5).ok).toBe(true);
      caps.giveBack("x", "a", { like: 1 });
    }
    expect(caps.tried()).toEqual({ "x|a|like": 0 });
    // successes stop at the cap, whatever the buffer
    for (let i = 0; i < 2; i++) caps.take("x", "a", { like: 1 }, { like: 2 }, 0.5);
    expect(caps.take("x", "a", { like: 1 }, { like: 2 }, 0.5)).toMatchObject({ ok: false, cap: 2 });
  });

  it("a caps file from before tries were kept reads its uses as tries", () => {
    const dir = mkdtempSync(join(tmpdir(), "caps-"));
    const path = join(dir, "caps.json");
    writeFileSync(path, JSON.stringify({ day: "2026-09-29", used: { "x|a|like": 3 } }));
    const caps = fileCaps(path, () => noon);
    expect(caps.tried()).toEqual({ "x|a|like": 3 });
    expect(caps.take("x", "a", { like: 1 }, { like: 3 }, 0.34).ok).toBe(false);
  });

  const follows = (out: () => Promise<unknown>, now: () => number = () => noon) => {
    const caps = memoryCaps(now);
    const browser = fakeBrowser([]);
    browser.on(linkedinConnect, out as never);
    const sites = siteFacade([{ ...linkedin, pace: { gapMs: 0 } }], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "linkedin/connect" ? (linkedinConnect as never) : null),
      caps,
      now,
      accountOf: async (_site, name) => (name === "linkedin@wren" ? "w@x.com" : null),
    });
    const call = () =>
      sites
        .call("linkedin", "POST", "/in/ada/connect", { vanity: "ada" }, "linkedin@wren")
        .catch((e: unknown) => e);
    return { caps, call };
  };

  it("a leg that broke before the site answered gives its slot back and keeps its own error", async () => {
    const { caps, call } = follows(async () => {
      throw new Error("browser did not start");
    });
    const err = await call();
    expect(err).not.toBeInstanceOf(SiteError);
    expect((err as Error).message).toBe("browser did not start");
    expect(Object.values(caps.tried()).every((n) => n === 0)).toBe(true);
    expect(caps.calls().at(-1)).toMatchObject({ outcome: "failed", spent: false });
  });

  it("an answer of already there spends a try, not a use", async () => {
    const { caps, call } = follows(async () => {
      markReached();
      return already({ connected: true, already: true });
    });
    await call();
    expect(Object.values(caps.today()).every((n) => n === 0)).toBe(true);
    expect(Object.values(caps.tried()).some((n) => n > 0)).toBe(true);
  });

  it("an act the site undid holds its bucket: 1 h, 3 h, 8 h, then 12 h each; a kept act starts again", () => {
    const H = 3_600_000;
    let t = noon;
    const caps = memoryCaps(() => t);
    const take = () => caps.take("tiktok", "w@x.com", { follow: 1 }, { follow: 100 });
    const undone = () => {
      expect(take().ok).toBe(true);
      caps.giveBack("tiktok", "w@x.com", { follow: 1 }, true);
      caps.hold("tiktok", "w@x.com", ["follow"]);
    };
    undone();
    expect(take()).toMatchObject({ ok: false, bucket: "follow", held: true, retryAfter: 3600 });
    // another bucket and another account go on
    expect(caps.take("tiktok", "w@x.com", { like: 1 }, { like: 30 }).ok).toBe(true);
    expect(caps.take("tiktok", "b@x.com", { follow: 1 }, { follow: 10 }).ok).toBe(true);
    expect(caps.held()).toEqual({ "tiktok|w@x.com|follow": { until: noon + H, step: 0 } });
    // each probe the site undoes holds longer, across the day turn: a day in all for four
    for (const [step, hours] of [3, 8, 12, 12].entries()) {
      t += (step === 0 ? 1 : ([3, 8, 12][step - 1] ?? 0)) * H;
      expect(caps.held()).toEqual({});
      undone();
      expect(take()).toMatchObject({ held: true, retryAfter: hours * 3600 });
      expect(Object.values(caps.held())[0]?.step).toBe(Math.min(step + 1, 3));
    }
    // the site keeps an act: the next undone one is a first again
    t += 12 * H;
    expect(take().ok).toBe(true);
    caps.kept("tiktok", "w@x.com", ["follow"]);
    undone();
    expect(take()).toMatchObject({ held: true, retryAfter: 3600 });
    // a day with no undone act after a hold ended: the same
    t += 25 * H + 1;
    undone();
    expect(take()).toMatchObject({ held: true, retryAfter: 3600 });
  });

  it("a leg that says the site undid its act: a 502, then a 429 that runs nothing", async () => {
    let runs = 0;
    const { caps, call } = follows(async () => {
      runs++;
      markReached();
      markLimited();
      throw new Error("LinkedIn did not keep the invite");
    });
    expect(await call()).toMatchObject({ status: 502 });
    expect(Object.keys(caps.held()).length).toBeGreaterThan(0);
    const again = await call();
    expect(again).toMatchObject({ status: 429 });
    expect((again as Error).message).toMatch(/is held for .*: the site undid an act/);
    expect(runs).toBe(1);
  });

  it("a page that shows the account limited holds every call of it, a ban from 12 h", async () => {
    let runs = 0;
    const { caps, call } = follows(async () => {
      runs++;
      markReached();
      markBanned({ site: "linkedin", kind: "restricted", said: "We've restricted your account" });
      throw new Error("restricted");
    });
    await call();
    const again = await call();
    expect(again).toMatchObject({ status: 429 });
    expect((again as Error).message).toMatch(/is held for .*showed the account limited/);
    expect(runs).toBe(1);
    expect(caps.accountHeld("linkedin", Object.keys(caps.held())[0]?.split("|")[1] ?? "")).toBe(
      12 * 3600,
    );
  });

  it("an account hold: limit from the first step, never below `from`, per account", () => {
    const caps = memoryCaps(() => noon);
    caps.hold("x", "a@x.com", ["*"]);
    expect(caps.accountHeld("x", "a@x.com")).toBe(3600);
    expect(caps.accountHeld("x", "b@x.com")).toBe(0);
    caps.hold("x", "b@x.com", ["*"], 3);
    expect(caps.accountHeld("x", "b@x.com")).toBe(12 * 3600);
  });

  it("a leg the site keeps starts its bucket's hold steps again", async () => {
    let t = noon;
    let undo = true;
    const { caps, call } = follows(
      async () => {
        markReached();
        if (!undo) return { sent: true };
        markLimited();
        throw new Error("LinkedIn did not keep the invite");
      },
      () => t,
    );
    const step = () => Object.values(caps.held())[0]?.step;
    await call();
    expect(step()).toBe(0);
    t += 3_600_000;
    undo = false;
    expect(await call()).toEqual({ sent: true });
    undo = true;
    await call();
    // without the kept act between them this would be step 1
    expect(step()).toBe(0);
  });
});

describe("an invite the page did not offer", () => {
  it("books a profile look, not one of the day's invites (2026-10-16)", async () => {
    const caps = memoryCaps(() => noon);
    const calls: string[] = [];
    const browser = fakeBrowser(calls);
    let offered = false;
    browser.on(linkedinConnect, async () =>
      offered ? { sent: true } : { sent: false, relationship: "pending" },
    );
    const sites = siteFacade([{ ...linkedin, pace: { gapMs: 0 } }], {
      http: httpClient({ fetch: fakeFetch(() => ({ status: 500 })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: browser,
      flow: (n) => (n === "linkedin/connect" ? (linkedinConnect as never) : null),
      caps,
      now: () => noon,
      accountOf: async (_site, name) => (name === "linkedin@wren" ? "w@x.com" : null),
    });
    const connect = () =>
      sites.call("linkedin", "POST", "/in/x-y/connect", { vanity: "x-y" }, "linkedin@wren");
    await connect();
    expect(caps.today()).toMatchObject({
      "linkedin|w@x.com|connect": 0,
      "linkedin|w@x.com|profile": 1,
      "linkedin|w@x.com|total": 1,
    });
    offered = true;
    await connect();
    expect(caps.today()).toMatchObject({
      "linkedin|w@x.com|connect": 1,
      "linkedin|w@x.com|profile": 1,
      "linkedin|w@x.com|total": 2,
    });
  });
});

describe("the caps ledger on disk", () => {
  it("writes a 0600 file per day beside the caps file, reads past a torn line, drops two-week-old days", () => {
    const dir = mkdtempSync(join(tmpdir(), "caps-"));
    const log = join(dir, "caps-calls");
    mkdirSync(log);
    writeFileSync(join(log, "2026-09-01.jsonl"), "{}\n");
    writeFileSync(join(log, "2026-09-20.jsonl"), "{}\n");
    const caps = fileCaps(join(dir, "caps.json"), () => noon);
    const row = {
      at: new Date(noon).toISOString(),
      site: "linkedin",
      account: "r@x.com",
      route: "GET /company/{handle}",
      use: { company: 1, total: 1 },
      caller: "wren:demo",
      outcome: "ok" as const,
    };
    caps.note(row);
    appendFileSync(join(log, "2026-09-29.jsonl"), '{"at":"torn');
    expect(caps.calls()).toEqual([row]);
    expect(statSync(join(log, "2026-09-29.jsonl")).mode & 0o777).toBe(0o600);
    expect(existsSync(join(log, "2026-09-01.jsonl"))).toBe(false);
    expect(existsSync(join(log, "2026-09-20.jsonl"))).toBe(true);
    // A new instance (a restart) reads the same day.
    expect(fileCaps(join(dir, "caps.json"), () => noon).calls("2026-09-29")).toEqual([row]);
  });
});

describe("a limits file that does not parse", () => {
  it("is not written over: an edit says why and leaves the owner's limits", () => {
    const path = join(mkdtempSync(join(tmpdir(), "limits-")), "limits.json");
    const typo = '{"linkedin":{"caps":{"connect":0}},}';
    writeFileSync(path, typo);
    expect(() => fileLimits(path).edit("reddit", () => ({ caps: { post: 3 } }))).toThrow(
      /fix it by hand/,
    );
    expect(readFileSync(path, "utf8")).toBe(typo);
  });
});
