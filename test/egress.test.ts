import { describe, expect, it } from "vitest";
import { memoryStore } from "../src/browser/blocks.js";
import { egressOf, proxyOf } from "../src/browser/egress.js";

const SIGNS_IN = new Set(["x", "linkedin", "google"]);
const deps = { signsIn: (s: string) => SIGNS_IN.has(s), sleep: async () => {} };
const of = (env: Record<string, string>, more: Partial<Parameters<typeof egressOf>[1]> = {}) =>
  egressOf((n) => env[n], { ...deps, ...more });

describe("proxyOf", () => {
  it("parses http, https and socks5; host with port, v6 host, no port; decodes the login", () => {
    expect(proxyOf("http://u%40x:p%3Aw@isp.example:8080", "E")).toEqual({
      server: "http://isp.example:8080",
      username: "u@x",
      password: "p:w",
    });
    expect(proxyOf("HTTPS://User:Pw@Proxy.Example:443", "E")).toEqual({
      server: "https://proxy.example",
      username: "User",
      password: "Pw",
    });
    expect(proxyOf("http://[2001:db8::1]:8080", "E")).toEqual({
      server: "http://[2001:db8::1]:8080",
    });
    expect(proxyOf("socks5://h:1080", "E")).toEqual({ server: "socks5://h:1080" });
    expect(proxyOf("http://u@h:1", "E")).toEqual({ server: "http://h:1", username: "u" });
  });

  it("refuses bad URLs by the key's name, never echoing the URL", () => {
    expect(() => proxyOf("secret-pass@nohost", "EGRESS_ISP")).toThrow(/^EGRESS_ISP is not a URL/);
    expect(() => proxyOf("socks4://h:1080", "E")).toThrow(/http, https or socks5/);
    expect(() => proxyOf("socks5://u:p@h:1080", "E")).toThrow(/no login on a socks5/);
    expect(() => proxyOf("socks5://:secret@h:1080", "E")).toThrow(/no login on a socks5/);
    try {
      proxyOf("ftp://user:secret@h:1", "E");
    } catch (e) {
      expect(String(e)).not.toContain("secret");
    }
  });
});

describe("egress mapping", () => {
  const env = {
    EGRESS_SITES: " web:Mobile , LinkedIn@Research:isp, reddit:direct ",
    EGRESS_MOBILE: "http://m:pw@modem.lan:3128",
    EGRESS_MOBILE_ROTATE: "http://modem.lan/rotate?token=t",
    EGRESS_ISP: "http://u:p@isp.example:8080",
    EGRESS_ISP_TZ: "America/Chicago",
  };

  it("a site covers its profiles; a profile covers only itself; direct and unlisted go direct", () => {
    const e = of(env);
    expect(e.exitFor("web")).toMatchObject({ name: "mobile", rotates: true });
    expect(e.exitFor("web@two")?.name).toBe("mobile");
    expect(e.exitFor("linkedin@research")).toEqual({
      name: "isp",
      proxy: { server: "http://isp.example:8080", username: "u", password: "p" },
      timezone: "America/Chicago",
      rotates: false,
    });
    // His own `linkedin` stays on its own line.
    expect(e.exitFor("linkedin")).toBeNull();
    expect(e.exitFor("reddit")).toBeNull();
    expect(e.exitFor("x")).toBeNull();
    expect(e.exitFor("webx")).toBeNull();
  });

  it("describes mappings with no URLs", () => {
    const lines = of(env).describe();
    expect(lines).toEqual(["web → mobile (rotates)", "linkedin@research → isp", "reddit → direct"]);
    expect(lines.join(" ")).not.toMatch(/pw|token|modem/);
  });

  it("nothing set: every profile goes direct", () => {
    const e = of({});
    expect(e.exitFor("web")).toBeNull();
    expect(of({ EGRESS_SITES: " , " }).exitFor("web")).toBeNull();
  });

  it("* covers every profile not named", () => {
    const e = of({ EGRESS_SITES: "*:isp,web:direct", EGRESS_ISP: "http://h:1" });
    expect(e.exitFor("anything@else")?.name).toBe("isp");
    expect(e.exitFor("web")).toBeNull();
  });

  it("refuses config it cannot honor, naming the key", () => {
    expect(() => of({ EGRESS_SITES: "web" })).toThrow(/"web" is not <site or profile>:<exit>/);
    expect(() => of({ EGRESS_SITES: "web:mo-bile" })).toThrow(/is not <site/);
    expect(() => of({ EGRESS_SITES: "web:mobile" })).toThrow(/EGRESS_MOBILE is unset/);
    expect(() => of({ ...env, EGRESS_ISP_TZ: "America/Chicgo" })).toThrow(
      /EGRESS_ISP_TZ: not an IANA/,
    );
    expect(() => of({ ...env, EGRESS_MOBILE_ROTATE: "modem.lan/rotate" })).toThrow(
      /ROTATE needs an http/,
    );
    expect(() => of({ ...env, EGRESS_MOBILE_GAP: "-1" })).toThrow(/EGRESS_MOBILE_GAP/);
  });

  it("a rotating exit never serves a site we sign in to, nor *", () => {
    expect(() => of({ ...env, EGRESS_SITES: "x@wren:mobile" })).toThrow(
      /x@wren signs in, so it cannot use mobile/,
    );
    expect(() => of({ ...env, EGRESS_SITES: "*:mobile" })).toThrow(/\* signs in/);
    // A static exit may.
    expect(of({ ...env, EGRESS_SITES: "x@wren:isp" }).exitFor("x@wren")?.name).toBe("isp");
  });
});

describe("new IP", () => {
  const env = {
    EGRESS_SITES: "web:mobile,linkedin@research:isp",
    EGRESS_MOBILE: "http://modem.lan:3128",
    EGRESS_MOBILE_ROTATE: "http://modem.lan/rotate",
    EGRESS_ISP: "http://isp.example:8080",
  };
  const counting = (status = 200) => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      return new Response("", { status });
    }) as unknown as typeof fetch;
    return { calls, f };
  };

  it("rotates through the URL, then waits the gap; two callers at once share one rotation", async () => {
    let t = 0;
    const { calls, f } = counting();
    const e = of(env, { fetch: f, now: () => t });
    const [a, b] = await Promise.all([e.newIp("web"), e.newIp("web@two")]);
    expect([a, b]).toEqual([true, true]);
    expect(calls).toEqual(["http://modem.lan/rotate"]);
    t = 60_000;
    expect(await e.newIp("web")).toBe(false);
    t = 120_000;
    expect(await e.newIp("web")).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("false for a static exit, the machine's line, or a failed rotate URL", async () => {
    const { calls, f } = counting(500);
    const e = of(env, { fetch: f });
    expect(await e.newIp("linkedin@research")).toBe(false);
    expect(await e.newIp("reddit")).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await e.newIp("web")).toBe(false);
    const thrown = of(env, {
      fetch: (async () => {
        throw new Error("down");
      }) as unknown as typeof fetch,
    });
    expect(await thrown.newIp("web")).toBe(false);
  });
});

describe("escalation (designs/2026-12-20-proxy-escalation.md)", () => {
  const RESI = {
    EGRESS_RESI: "http://u:p@gw.example:10001",
    EGRESS_RESI_TZ: "America/New_York",
    EGRESS_RESI_STICKY: "10000-10002",
  };
  const ON = { ...RESI, EGRESS_ESCALATE: "resi" };
  const clock = (t0 = new Date(2026, 11, 20, 9).getTime()) => {
    const c = { t: t0, now: () => c.t };
    return c;
  };
  const setup = (env: Record<string, string>, c = clock()) => {
    const state = memoryStore(c.now);
    return { e: of(env, { now: c.now, state }), state, c };
  };

  it("does nothing unless EGRESS_ESCALATE names an exit whose URL is set", async () => {
    for (const env of [RESI, { EGRESS_ESCALATE: "resi" }, { ...RESI, EGRESS_ESCALATE: "direct" }]) {
      const { e, state } = setup(env);
      expect(e.escalation).toBeNull();
      expect(e.blocked("acme", null, "http-403")).toBeNull();
      expect(e.exitFor("acme")).toBeNull();
      expect(await e.launch("acme")).toBeNull();
      expect(state.read().hot).toEqual({});
    }
    expect(of({ EGRESS_ESCALATE: "resi" }).describe()).toEqual([
      "escalate: off (EGRESS_RESI unset)",
    ]);
  });

  it("a block on direct makes the site hot: the next launch goes through the exit", () => {
    const { e } = setup(ON);
    expect(e.escalation).toBe("resi");
    expect(e.exitFor("acme")).toBeNull();
    expect(e.blocked("acme@me", null, "datadome-ban")).toEqual({
      code: "datadome-ban",
      next: "retry: the next launch goes through resi",
    });
    expect(e.exitFor("acme")?.name).toBe("resi");
    expect(e.exitFor("acme@other")?.name).toBe("resi");
    expect(e.exitFor("other")).toBeNull();
    expect(e.movedSince("acme", 0)).toMatch(/goes through resi/);
    const lines = e.describe().join(" ");
    expect(lines).toMatch(/escalate → resi \(0\.00\/1\.00 GB today, sticky 10000-10002\)/);
    expect(lines).toMatch(/acme hot \(datadome-ban, 6h left\) → resi/);
    expect(lines).not.toMatch(/gw\.example|:p@/);
  });

  it("a site we sign in to never escalates; a hand map wins", () => {
    const { e } = setup({ ...ON, EGRESS_SITES: "acme:direct,beta:resi" });
    expect(e.blocked("linkedin", null, "http-403")).toBeNull();
    expect(e.exitFor("linkedin")).toBeNull();
    expect(e.blocked("acme", null, "http-403")).toBeNull();
    expect(e.exitFor("acme")).toBeNull();
    // mapped by hand: no note, today's way
    expect(e.blocked("beta", "resi", "http-403")).toBeNull();
    expect(e.exitFor("beta")?.name).toBe("resi");
  });

  it("one proxy try: a block behind the exit is a person's, and the site goes home", () => {
    const { e } = setup(ON);
    e.blocked("acme", null, "http-403");
    expect(e.blocked("acme", "resi", "http-403")?.next).toMatch(/^person: acme blocks resi too/);
    expect(e.exitFor("acme")).toBeNull();
    expect(e.movedSince("acme", 0)).toBeNull();
  });

  it("marks expire after EGRESS_HOT_HOURS", () => {
    const { e, c } = setup({ ...ON, EGRESS_HOT_HOURS: "2" });
    e.blocked("acme", null, "http-429");
    c.t += 2 * 3_600_000 - 1;
    expect(e.exitFor("acme")?.name).toBe("resi");
    c.t += 1;
    expect(e.exitFor("acme")).toBeNull();
    expect(e.describe().join(" ")).not.toMatch(/acme hot/);
  });

  it("sticky ports advance per launch and wrap; the TZ set wins over a lookup", async () => {
    const { e } = setup({ ...ON, EGRESS_RESI_LAUNCHES_DAY: "9" });
    e.blocked("acme", null, "http-403");
    const ports: string[] = [];
    for (let i = 0; i < 4; i++) ports.push((await e.launch("acme"))?.proxy.server ?? "");
    expect(ports).toEqual([
      "http://gw.example:10000",
      "http://gw.example:10001",
      "http://gw.example:10002",
      "http://gw.example:10000",
    ]);
    expect(await e.launch("acme")).toMatchObject({
      name: "resi",
      timezone: "America/New_York",
      proxy: { username: "u", password: "p" },
      lean: true,
      runCapBytes: 50 * 1024 * 1024,
      escalated: true,
    });
  });

  it("no TZ: the zone comes from a lookup through the exit, once per sticky session", async () => {
    const { EGRESS_RESI_TZ: _tz, ...noTz } = ON;
    const asked: string[] = [];
    const e = of(
      { ...noTz, EGRESS_RESI_LAUNCHES_DAY: "9" },
      {
        state: memoryStore(),
        lookup: async (p) => {
          asked.push(p.server);
          return { timezone: "America/Chicago" };
        },
      },
    );
    e.blocked("acme", null, "http-403");
    expect((await e.launch("acme"))?.timezone).toBe("America/Chicago");
    for (let i = 0; i < 3; i++) await e.launch("acme");
    expect(asked).toEqual([
      "http://gw.example:10000",
      "http://gw.example:10001",
      "http://gw.example:10002",
    ]);
    const bad = of(noTz, { state: memoryStore(), lookup: async () => ({ timezone: "Mars/Base" }) });
    bad.blocked("acme", null, "http-403");
    expect((await bad.launch("acme"))?.timezone).toBeUndefined();
  });

  it("the day cap sends the site home and blocks to a person; a new day starts at 0", () => {
    const { e, c } = setup({ ...ON, EGRESS_RESI_GB_DAY: "0.5" });
    e.blocked("acme", null, "http-403");
    e.spent("resi", 0.5 * 1024 ** 3 - 1);
    expect(e.exitFor("acme")?.name).toBe("resi");
    e.spent("resi", 1);
    expect(e.exitFor("acme")).toBeNull();
    expect(e.blocked("acme", null, "http-403")?.next).toBe(
      "person: resi is at its 0.50 GB cap today",
    );
    c.t += 86_400_000;
    expect(e.blocked("acme", null, "http-403")?.next).toMatch(/^retry/);
  });

  it("the 6th launch for a site in a day goes home", async () => {
    const { e } = setup(ON);
    e.blocked("acme", null, "http-403");
    for (let i = 0; i < 5; i++) expect((await e.launch("acme"))?.name).toBe("resi");
    expect(e.exitFor("acme")).toBeNull();
    expect(await e.launch("acme")).toBeNull();
    expect(e.blocked("acme", null, "http-403")?.next).toBe(
      "person: acme had 5 launches through resi today",
    );
    // another site has its own count
    e.blocked("beta", null, "http-403");
    expect((await e.launch("beta"))?.name).toBe("resi");
  });

  it("refuses limits it cannot read", () => {
    expect(() => of({ ...ON, EGRESS_RESI_STICKY: "10999-10000" })).toThrow(/_STICKY: a port range/);
    expect(() => of({ ...ON, EGRESS_RESI_MB_RUN: "-1" })).toThrow(/_MB_RUN: a number/);
    expect(() => of({ ...ON, EGRESS_HOT_HOURS: "x" })).toThrow(/EGRESS_HOT_HOURS/);
    expect(() => of({ ...ON, EGRESS_ESCALATE: "re-si" })).toThrow(/EGRESS_ESCALATE/);
  });
});
