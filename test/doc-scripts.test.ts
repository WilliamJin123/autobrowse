// Scripts in every document without patchright's rewrite (WA-1525, src/browser/doc-scripts.ts)
import { createServer, type Server } from "node:http";
import { chromium as patchright } from "patchright";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runInEveryDocument, startTrace } from "../src/browser/doc-scripts.js";

const BODY = `<!doctype html><title>t</title><button id=b>go</button>`;
let srv: Server;
let port = 0;
beforeAll(async () => {
  srv = createServer((q, r) => {
    r.setHeader("content-type", "text/html");
    // /outer frames the other site: an out-of-process frame
    if (q.url === "/outer")
      return r.end(`${BODY}<iframe src="http://localhost:${port}/inner"></iframe>`);
    if (q.url === "/same") return r.end(`${BODY}<iframe src="/inner"></iframe>`);
    if (q.url === "/err")
      return r.end(`${BODY}<script>setTimeout(() => { throw new Error("boom") })</script>`);
    r.end(BODY);
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const a = srv.address();
  port = typeof a === "object" && a ? a.port : 0;
});
afterAll(() => srv.close());
const at = (path: string) => `http://127.0.0.1:${port}${path}`;

const REPORTER = `report({ start: location.pathname, state: document.readyState });
  document.addEventListener('click', (e) => report({ click: e.target.id, path: location.pathname }), true);`;

for (const [name, lib] of [
  ["patchright", patchright as unknown as typeof chromium],
  ["playwright", chromium],
] as const) {
  describe(name, () => {
    let b: Browser;
    beforeAll(async () => {
      b = await lib.launch();
    });
    afterAll(() => b.close());

    it("runs in the open document and each new one; reports reach Node; the page sees nothing", async () => {
      const ctx = await b.newContext();
      const p = await ctx.newPage();
      await p.goto(at("/one"));
      const keys = await p.evaluate("Object.keys(window).join()");
      const got: Array<{ v: unknown; page: unknown }> = [];
      await runInEveryDocument(ctx, {
        isolated: REPORTER,
        onReport: (v, page) => got.push({ v, page }),
      });
      await expect.poll(() => got.length).toBe(1);
      expect(got[0]).toEqual({ v: { start: "/one", state: "complete" }, page: p });
      await p.click("#b");
      await p.goto(at("/two"));
      await p.click("#b");
      const p2 = await ctx.newPage();
      await p2.goto(at("/three"));
      await p2.click("#b");
      const clicked3 = () => got.find((g) => (g.v as { path?: string }).path === "/three");
      await expect.poll(clicked3).toBeTruthy();
      expect(got.slice(0, 4).map((g) => g.v)).toEqual([
        { start: "/one", state: "complete" },
        { click: "b", path: "/one" },
        { start: "/two", state: "loading" },
        { click: "b", path: "/two" },
      ]);
      // a new tab is hooked once it exists: its first load may be over by then
      expect(got.map((g) => g.v)).toContainEqual({ start: "/three", state: expect.any(String) });
      expect(clicked3()?.page).toBe(p2);
      await p.goto(at("/one"));
      expect(await p.evaluate("Object.keys(window).join()")).toBe(keys);
      await ctx.close();
    });

    it("the main part forwards the page's own errors", async () => {
      const p = await b.newPage();
      const got: unknown[] = [];
      await runInEveryDocument(p, {
        isolated: "",
        main: `addEventListener('error', (e) => report({ error: e.message }));`,
        onReport: (v) => got.push(v),
      });
      await p.goto(at("/err"));
      await expect.poll(() => got).toEqual([{ error: "Uncaught Error: boom" }]);
      await p.close();
    });

    it("reaches an out-of-process frame", async () => {
      // headless runs one process for both sites unless told not to
      const iso = await lib.launch({ args: ["--site-per-process"] });
      const p = await iso.newPage();
      const got: unknown[] = [];
      await runInEveryDocument(p, { isolated: REPORTER, onReport: (v) => got.push(v) });
      await p.goto(at("/outer"));
      await p.frameLocator("iframe").locator("#b").click();
      await expect.poll(() => got).toContainEqual({ click: "b", path: "/inner" });
      await iso.close();
    });

    // patchright's bundled headless build runs no CDP document script in a same-process
    // child frame; the Chrome for Testing build we run does (probed 12-02)
    it.skipIf(name === "patchright")("reaches a same-process child frame", async () => {
      const p = await b.newPage();
      const got: unknown[] = [];
      await runInEveryDocument(p, { isolated: REPORTER, onReport: (v) => got.push(v) });
      await p.goto(at("/same"));
      await p.frameLocator("iframe").locator("#b").click();
      await expect.poll(() => got).toContainEqual({ click: "b", path: "/inner" });
      await p.close();
    });

    it("no trace on Chrome", async () => {
      const ctx = await b.newContext();
      await ctx.newPage();
      expect(await startTrace(ctx, { screenshots: false, snapshots: false })).toBe(false);
      await ctx.close();
    });
  });
}

// The bug itself: patchright serves the document itself (Fetch.fulfillRequest) once it holds an init script.
describe("patchright document rewrite", () => {
  let b: Browser;
  beforeAll(async () => {
    b = await (patchright as unknown as typeof chromium).launch();
  });
  afterAll(() => b.close());
  const protocol = async (hook: (p: import("playwright").Page) => Promise<unknown>) => {
    const p = await b.newPage();
    await hook(p);
    await p.goto(at("/plain"));
    // a document patchright fulfilled itself has no network protocol
    const n = await p.evaluate("performance.getEntriesByType('navigation')[0].nextHopProtocol");
    await p.close();
    return n;
  };

  it("addInitScript makes patchright serve the document (control); runInEveryDocument does not", async () => {
    expect(await protocol((p) => p.addInitScript("1"))).toBe("");
    expect(
      await protocol((p) => runInEveryDocument(p, { isolated: "1", onReport: () => undefined })),
    ).toBe("http/1.1");
  });
});
