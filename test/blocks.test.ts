import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { afterAll, describe, expect, it } from "vitest";
import {
  blockOfCaptcha,
  blockOfPage,
  dayOf,
  fileStore,
  memoryStore,
} from "../src/browser/blocks.js";
import { egressOf } from "../src/browser/egress.js";
import { meterExit } from "../src/browser/exit-meter.js";
import { defineFlow, flowRunner } from "../src/browser/flow.js";
import { IpBlocked } from "../src/browser/session.js";
import { errorOf } from "../src/errors.js";

describe("what counts as a block", () => {
  const page = (o: Partial<Parameters<typeof blockOfPage>[0]> = {}) =>
    blockOfPage({ text: "Senior engineer, apply now", frames: [], ...o });

  it("a 403 or 429 on the main document; not a 404, a 5xx or a login wall", () => {
    expect(page({ status: 403 })).toBe("http-403");
    expect(page({ status: 429 })).toBe("http-429");
    expect(page({ status: 404 })).toBeNull();
    expect(page({ status: 503, text: "Down for maintenance" })).toBeNull();
    expect(page({ status: 403, wall: "login" })).toBeNull();
    expect(page({ status: 200 })).toBeNull();
  });

  it("DataDome's ban frame, Cloudflare's block page, a thin bot wall", () => {
    const dd = "https://geo.captcha-delivery.com/captcha/?initialCid=x&hash=y&t=bv&s=1";
    expect(page({ frames: [dd] })).toBe("datadome-ban");
    expect(page({ frames: [dd.replace("t=bv", "t=fe")] })).toBeNull();
    expect(page({ text: "Sorry, you have been blocked. Ray ID: 8f" })).toBe("cloudflare-block");
    expect(page({ text: "Error 1020 Access denied" })).toBe("cloudflare-block");
    expect(page({ text: "We noticed unusual activity from your network." })).toBe("bot-wall");
    // a long page that says "automated tools" is a job post, no wall
    expect(page({ text: `We build automated tools. ${"x".repeat(2000)}` })).toBeNull();
  });

  it("a 403 with a captcha frame waits for the solver when one tries next", () => {
    const frames = ["https://geo.captcha-delivery.com/captcha/?initialCid=x&t=fe"];
    expect(page({ status: 403, frames, captchaFirst: true })).toBeNull();
    expect(page({ status: 403, frames })).toBe("http-403");
  });

  it("Cloudflare's challenge 403 is no block: its Turnstile decides", () => {
    expect(page({ status: 403, text: "Just a moment..." })).toBeNull();
    expect(
      page({ status: 403, frames: ["https://challenges.cloudflare.com/cdn-cgi/challenge"] }),
    ).toBeNull();
  });

  it("captchas: DataDome's ban; a slider or a Turnstile still failing with no tries left", () => {
    const no = { solved: false } as const;
    expect(blockOfCaptcha({ ...no, vendor: "datadome", code: "banned" }, 1)).toBe("datadome-ban");
    expect(blockOfCaptcha({ ...no, vendor: "datadome", code: "person" }, 1)).toBe(
      "datadome-slider",
    );
    expect(blockOfCaptcha({ ...no, vendor: "datadome", code: "unsolved" }, 1)).toBeNull();
    expect(blockOfCaptcha({ ...no, vendor: "datadome", code: "unsolved" }, 0)).toBe(
      "datadome-slider",
    );
    expect(blockOfCaptcha({ solved: true, vendor: "datadome" }, 1)).toBeNull();
    expect(blockOfCaptcha({ ...no, vendor: "turnstile", code: "unsolved" }, 1)).toBeNull();
    expect(blockOfCaptcha({ ...no, vendor: "turnstile", code: "unsolved" }, 0)).toBe("turnstile");
    expect(blockOfCaptcha({ ...no, vendor: "recaptcha", code: "unsolved" }, 0)).toBeNull();
    expect(blockOfCaptcha({ ...no, vendor: null, code: "none" }, 0)).toBeNull();
  });
});

describe("the state file", () => {
  it("counters from two writers add up", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "autobrowse-egress-")), "egress.json");
    const writer = join(import.meta.dirname, "fixtures", "egress-writer.mjs");
    const one = () =>
      new Promise<number>((ok, fail) =>
        spawn(process.execPath, ["--import", "tsx", writer, file, "150"], { stdio: "inherit" })
          .on("exit", (c) => ok(c ?? 1))
          .on("error", fail),
      );
    expect(await Promise.all([one(), one(), one()])).toEqual([0, 0, 0]);
    expect(fileStore(file).read().bytes.resi).toBe(450);
  });

  it("a new day starts the counters at 0 and keeps the marks and ports", () => {
    const c = { t: new Date(2026, 11, 20, 23).getTime() };
    const s = memoryStore(() => c.t);
    s.update((x) => {
      x.bytes.resi = 9;
      x.launches["resi acme"] = 3;
      x.port.resi = 4;
      x.hot.acme = { exit: "resi", code: "http-403", at: c.t, on: "direct" };
    });
    c.t += 2 * 3_600_000;
    const next = s.read();
    expect(next.day).toBe(dayOf(c.t));
    expect(next.bytes).toEqual({});
    expect(next.launches).toEqual({});
    expect(next.port.resi).toBe(4);
    expect(next.hot.acme?.code).toBe("http-403");
  });
});

describe("in a browser", () => {
  const hits: string[] = [];
  const server = createServer((q, r) => {
    hits.push(q.url ?? "");
    const html = (status: number, body: string) =>
      r.writeHead(status, { "content-type": "text/html" }).end(body);
    if (q.url === "/403") return html(403, "<title>Forbidden</title><p>Forbidden</p>");
    if (q.url === "/404") return html(404, "<title>Not found</title><p>No such job</p>");
    if (q.url === "/login") return html(200, "<form><input type=password></form>");
    if (q.url === "/bv")
      return html(
        200,
        '<p>Access</p><iframe src="/dd?u=captcha-delivery.com/captcha/?initialCid=x&t=bv"></iframe>',
      );
    if (q.url === "/big") return html(200, `<p>${"x".repeat(200_000)}</p>`);
    if (q.url?.startsWith("/pic"))
      return html(
        200,
        `<img src="/a.png"><script src="/s.js"></script><iframe src="http://localhost:${(server.address() as AddressInfo).port}/frame"></iframe>`,
      );
    if (q.url === "/frame") return html(200, '<img src="/cap.png">');
    if (q.url === "/cap.png") return r.writeHead(200, { "content-type": "image/png" }).end("png");
    if (q.url === "/s.js")
      return r
        .writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" })
        .end("1");
    if (q.url === "/a.png") return r.writeHead(200, { "content-type": "image/png" }).end("png");
    return html(200, "<p>ok</p>");
  });
  const ready = new Promise<string>((ok) =>
    server.listen(0, "127.0.0.1", () =>
      ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
  afterAll(() => server.close());

  it("a 403 or a DataDome ban frame marks the site hot and fails retryable; a 404 or a login wall does not", async () => {
    const base = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-blocks-"));
    const state = memoryStore();
    const egress = egressOf(
      (n) =>
        ({ EGRESS_RESI: "http://u:p@gw.example:10001", EGRESS_ESCALATE: "resi" })[n] as
          | string
          | undefined,
      { signsIn: () => false, state },
    );
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
        egress,
      },
      { pace: null },
    );
    const run = (site: string, path: string) =>
      runner
        .run(
          defineFlow<undefined, void>({
            site,
            name: "open",
            async run(fp) {
              await fp.open(`${base}${path}`);
            },
          }),
          undefined,
        )
        .then(
          () => null,
          (err: unknown) => err,
        );
    const blocked = await run("a403", "/403");
    expect(blocked).toBeInstanceOf(IpBlocked);
    expect(errorOf(blocked)).toMatchObject({ code: "ip_blocked", retryable: true });
    expect(String((blocked as Error).message)).toMatch(/next launch goes through resi/);
    expect(await run("abv", "/bv")).toBeInstanceOf(IpBlocked);
    expect(await run("a404", "/404")).toBeNull();
    const login = await run("alogin", "/login");
    expect(login).not.toBeInstanceOf(IpBlocked);
    expect(Object.keys(state.read().hot).sort()).toEqual(["a403", "abv"]);
    expect(state.read().hot.a403).toMatchObject({ exit: "resi", code: "http-403", on: "direct" });
    expect(state.read().hot.abv?.code).toBe("datadome-ban");
  }, 60_000);

  it("a browser with no CDP session says once that it is not metered; a page gone early does not", async () => {
    let onPage: (p: unknown) => void = () => {};
    const open = { isClosed: () => false };
    let said = 0;
    const context = {
      newCDPSession: async () => {
        throw new Error("CDP session is only available in Chromium");
      },
      pages: () => [{ isClosed: () => true }],
      on: (_: string, f: (p: unknown) => void) => {
        onPage = f;
      },
      off: () => undefined,
    };
    const meter = await meterExit(context as never, {
      lean: true,
      runCapBytes: 1,
      spent: () => undefined,
      onCap: () => undefined,
      onUnmetered: () => {
        said++;
      },
    });
    expect(said).toBe(0);
    onPage(open);
    onPage(open);
    await expect.poll(() => said).toBe(1);
    await meter.stop();
    expect(said).toBe(1);
  });

  it("the meter counts wire bytes, keeps page images off, and the run cap refuses every request after", async () => {
    const base = await ready;
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      let spent = 0;
      let capped = 0;
      const meter = await meterExit(context, {
        lean: true,
        runCapBytes: 150_000,
        spent: (b) => {
          spent += b;
        },
        onCap: () => {
          capped++;
        },
        // the frame's host stands in for a captcha vendor's
        keep: (url) => url.startsWith("http://localhost:"),
      });
      hits.length = 0;
      await page.goto(`${base}/pic`);
      await page.waitForTimeout(500);
      // lean: no picture on the page; scripts load; the captcha frame keeps its picture
      expect(hits.sort()).toEqual(["/cap.png", "/frame", "/pic", "/s.js"]);
      expect(meter.capped()).toBe(false);
      await page.goto(`${base}/big`);
      await expect.poll(() => meter.capped()).toBe(true);
      expect(meter.bytes()).toBeGreaterThan(200_000);
      expect(capped).toBe(1);
      await page.waitForTimeout(200);
      hits.length = 0;
      await expect(page.goto(`${base}/pic?2`)).rejects.toThrow(/ERR_BLOCKED_BY_CLIENT/);
      expect(hits).toEqual([]);
      await meter.stop();
      expect(spent).toBe(meter.bytes());
    } finally {
      await browser.close();
    }
  }, 60_000);
});
