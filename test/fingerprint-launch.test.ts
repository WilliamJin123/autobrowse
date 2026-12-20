/**
 * What a local launch hands Chrome for a proxied profile: the WebRTC flag and
 * the proxy's time zone. Patchright is faked; no browser starts.
 */
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Egress } from "../src/browser/egress.js";
import { testingBinary } from "../src/browser/engines.js";
import {
  chromeBrands,
  type Fingerprint,
  fingerprintFile,
  fingerprintKey,
  savedFingerprint,
  saveFingerprint,
  secChUa,
} from "../src/browser/fingerprint.js";
import type { BrowserOptions } from "../src/browser/session.js";

type Launch = {
  args: string[];
  proxy?: unknown;
  env?: Record<string, string | undefined>;
  executablePath?: string;
  channel?: string;
};
const launches: Launch[] = [];
/** What the fake browser learns and says its version is. */
const fake = vi.hoisted(() => ({
  learned: { headless: false, fingerprint: { metadata: { brands: [] } } } as unknown,
  product: "",
}));

vi.mock("patchright", () => {
  // evaluate: the launch readiness probe (P8)
  const page: Record<string, unknown> = { on: () => undefined, evaluate: async () => 1 };
  const context = {
    pages: () => [page],
    newPage: async () => page,
    newCDPSession: async () => ({
      send: async (m: string) =>
        m === "Browser.getVersion" ? { product: fake.product } : undefined,
      on: () => undefined,
    }),
    setExtraHTTPHeaders: async () => undefined,
    on: () => undefined,
    once: () => undefined,
    close: async () => undefined,
  };
  page.context = () => context;
  return {
    chromium: {
      launchPersistentContext: async (_dir: string, o: Launch) => {
        launches.push(o);
        return context;
      },
    },
  };
});
vi.mock("../src/browser/reap.js", () => ({
  reapOrphans: async () => [],
  reapTempDirs: async () => undefined,
  reapCodeSignClones: async () => [],
  listProcs: async () => [],
  profileRoots: () => [],
}));
vi.mock("../src/browser/webauthn.js", () => ({
  virtualAuthenticator: () => ({ export: async () => [] }),
}));
vi.mock("../src/browser/fingerprint.js", async (orig) => ({
  ...(await orig<typeof import("../src/browser/fingerprint.js")>()),
  // The launched browser already says the headed fingerprint: no relaunch.
  learnFingerprint: async () => fake.learned,
}));

const opts = (o: Partial<BrowserOptions> = {}): BrowserOptions => ({
  tier: "local",
  profilesDir: "/nonexistent/profiles",
  artifactsDir: "/nonexistent/artifacts",
  engine: "chrome",
  ...o,
});
const PROXY = { server: "http://isp.example:8080" };
/** One exit for the profiles starting with `site`, saying `timezone` when given. */
const egressFor = (site: string, timezone?: string): Egress => {
  const exitFor = (profile: string) =>
    profile.startsWith(site)
      ? { name: "isp", proxy: PROXY, rotates: false, ...(timezone ? { timezone } : {}) }
      : null;
  return {
    escalation: null,
    exitFor,
    launch: async (profile) => {
      const e = exitFor(profile);
      return e ? { ...e, lean: false, runCapBytes: 0 } : null;
    },
    blocked: () => null,
    spent: () => undefined,
    movedSince: () => null,
    newIp: async () => false,
    describe: () => [],
  };
};

async function launchOf(site: string, o: Partial<BrowserOptions>): Promise<Launch> {
  const { openSession } = await import("../src/browser/session.js");
  launches.length = 0;
  await openSession(site, opts(o));
  const got = launches.at(-1);
  if (!got) throw new Error("nothing launched");
  return got;
}

const WEBRTC = "--webrtc-ip-handling-policy=disable_non_proxied_udp";

describe("local launch behind a proxy", () => {
  it("proxied: the proxy, WebRTC held to it, and the exit's zone", async () => {
    const l = await launchOf("x", {
      egress: egressFor("x", "America/Chicago"),
      timezone: "America/New_York",
    });
    expect(l.proxy).toEqual(PROXY);
    expect(l.args).toContain(WEBRTC);
    expect(l.env?.TZ).toBe("America/Chicago");
  });

  it("proxied with no exit zone: falls back to the browser's zone", async () => {
    const l = await launchOf("x", { egress: egressFor("x"), timezone: "America/New_York" });
    expect(l.env?.TZ).toBe("America/New_York");
  });

  it("not proxied: no proxy, no WebRTC flag, only the plain zone", async () => {
    const l = await launchOf("google", {
      egress: egressFor("x", "America/Chicago"),
      timezone: "America/New_York",
    });
    expect(l.proxy).toBeUndefined();
    expect(l.args).not.toContain(WEBRTC);
    expect(l.env?.TZ).toBe("America/New_York");
  });

  it("not proxied, only an exit's zone set: the machine's zone (no env)", async () => {
    const l = await launchOf("google", { egress: egressFor("x", "America/Chicago") });
    expect(l.env).toBeUndefined();
  });

  it("the profile, not the site, picks the proxy", async () => {
    const l = await launchOf("linkedin", {
      profile: "x@research",
      egress: egressFor("x@research", "America/Chicago"),
    });
    expect(l.proxy).toEqual(PROXY);
    expect(l.env?.TZ).toBe("America/Chicago");
  });

  it("always hides the automation flag", async () => {
    const l = await launchOf("google", {});
    expect(l.args).toContain("--disable-blink-features=AutomationControlled");
  });
});

describe("chrome build on a Mac", () => {
  const mac = process.platform === "darwin";
  it.runIf(mac)("stable: Google Chrome by channel, no infobar flag", async () => {
    const l = await launchOf("google", { chromeBuild: "stable" });
    expect(l.channel).toBe("chrome");
    expect(l.args).not.toContain("--disable-infobars");
  });

  it.runIf(mac && !!testingBinary())("testing: CfT by path, its bar hidden", async () => {
    const l = await launchOf("google", {});
    expect(l.executablePath).toBe(testingBinary());
    expect(l.args).toContain("--disable-infobars");
  });
});

describe("secChUa", () => {
  it("writes the header as Chrome 158 sent it", () => {
    expect(
      secChUa([
        { brand: "Chromium", version: "158" },
        { brand: "Not.A/Brand", version: "24" },
        { brand: "Google Chrome", version: "158" },
      ]),
    ).toBe('"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"');
  });
});

describe("chromeBrands", () => {
  const grease = { brand: "Not.A/Brand", version: "24" };
  it("adds Google Chrome in Chrome's own order (measured on 158)", () => {
    expect(chromeBrands([grease, { brand: "Chromium", version: "158" }])).toEqual([
      { brand: "Chromium", version: "158" },
      grease,
      { brand: "Google Chrome", version: "158" },
    ]);
  });

  it("orders by major % 6 and swaps HeadlessChrome out", () => {
    const at = (major: number) =>
      chromeBrands([
        { brand: "HeadlessChrome", version: `${major}` },
        { brand: "Chromium", version: `${major}` },
        grease,
      ]).map((b) => b.brand[0]);
    // [grease, Chromium, brand] placed by orders[major % 6]
    expect([156, 157, 158, 159, 160, 161].map((m) => at(m).join(""))).toEqual([
      "NCG",
      "NGC",
      "CNG",
      "GNC",
      "CGN",
      "GCN",
    ]);
  });

  it("keeps the full versions and leaves a list with no Chromium alone", () => {
    expect(
      chromeBrands([
        { brand: "Not.A/Brand", version: "24.0.0.0" },
        { brand: "Chromium", version: "158.0.8127.88" },
      ]).at(2),
    ).toEqual({ brand: "Google Chrome", version: "158.0.8127.88" });
    expect(chromeBrands([{ brand: "Microsoft Edge", version: "158" }])).toEqual([
      { brand: "Microsoft Edge", version: "158" },
    ]);
  });
});

describe("software WebGL flag by platform", () => {
  const real = process.platform;
  const setPlatform = (p: NodeJS.Platform) =>
    Object.defineProperty(process, "platform", { value: p, configurable: true });
  beforeEach(() => vi.resetModules());
  afterEach(() => setPlatform(real));

  it("on linux turns SwiftShader back on", async () => {
    setPlatform("linux");
    const l = await launchOf("google", {});
    expect(l.args).toContain("--enable-unsafe-swiftshader");
  });

  it("on a Mac leaves the GPU alone", async () => {
    setPlatform("darwin");
    // stable: a faked Mac on a Linux runner has no Chrome for Testing to find
    const l = await launchOf("google", { chromeBuild: "stable" });
    expect(l.args).not.toContain("--enable-unsafe-swiftshader");
  });
});

describe("learned fingerprint across processes", () => {
  const FP: Fingerprint = {
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36",
    platform: "MacIntel",
    acceptLanguage: "en-US",
    metadata: {
      brands: [],
      fullVersionList: [{ brand: "Chromium", version: "153.0.7000.12" }],
      platform: "macOS",
      platformVersion: "26.5.0",
      architecture: "arm",
      model: "",
      mobile: false,
      bitness: "64",
      wow64: false,
    },
  };
  /** A fresh process: no fingerprint in memory. */
  const freshLaunches = async () => {
    vi.resetModules();
    launches.length = 0;
    await (await import("../src/browser/session.js")).openSession("google", opts());
    return launches.length;
  };
  afterEach(() => {
    fake.learned = { headless: false, fingerprint: { metadata: { brands: [] } } };
    fake.product = "";
  });

  it("keeps one per binary build and OS: a new mtime is a new key; a bad file is none", () => {
    const file = join(tmpdir(), `fp-${process.pid}.json`);
    const bin = join(tmpdir(), `fp-bin-${process.pid}`);
    writeFileSync(bin, "");
    try {
      const key = fingerprintKey(bin);
      saveFingerprint(key, FP, file);
      expect(savedFingerprint(key, file)).toEqual(FP);
      utimesSync(bin, new Date(), new Date(Date.now() + 60_000));
      expect(fingerprintKey(bin)).not.toBe(key);
      writeFileSync(file, "{not json");
      expect(savedFingerprint(key, file)).toBeNull();
    } finally {
      rmSync(file, { force: true });
      rmSync(bin, { force: true });
    }
  });

  it.runIf(process.platform === "darwin" && !!testingBinary())(
    "headless: learned once, then each process launches once; a Chrome of another version relearns",
    async () => {
      rmSync(fingerprintFile(), { force: true });
      fake.learned = { headless: true, fingerprint: FP };
      fake.product = "HeadlessChrome/153.0.7000.12";
      // first process: the learn launch, then the relaunch that wears it
      expect(await freshLaunches()).toBe(2);
      // next process: the saved one fits the running build
      expect(await freshLaunches()).toBe(1);
      expect(launches[0]?.args).toContain(`--user-agent=${FP.userAgent}`);
      // the same key, another version running: launched bare, learned, worn
      fake.product = "HeadlessChrome/154.0.1.1";
      expect(await freshLaunches()).toBe(3);
      expect(launches[1]?.args.some((a) => a.startsWith("--user-agent="))).toBe(false);
    },
  );
});
