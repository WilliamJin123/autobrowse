// pageCall on both libraries, on a strict-CSP + Trusted Types page (designs/2026-12-02-page-world.md)
import { createServer, type Server } from "node:http";
import { chromium as patchright } from "patchright";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAGE_FNS } from "../src/browser/page-world.gen.js";
import { pageCall, pageInit, pageRunData } from "../src/browser/page-world.js";

const CSP = "script-src 'none'; require-trusted-types-for 'script'; trusted-types none";
const HTML = `<!doctype html><input id=a name=user maxlength=6><div id=host></div><div id=pad style="height:3000px"></div>`;
let srv: Server;
let url = "";
beforeAll(async () => {
  srv = createServer((_q, r) => {
    r.setHeader("Content-Security-Policy", CSP);
    r.end(HTML);
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const a = srv.address();
  url = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}/`;
});
afterAll(() => srv.close());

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

    it("runs page, element and handle functions; leaves no global", async () => {
      const p = await b.newPage();
      await p.goto(url);
      const keys = () => p.evaluate("Object.keys(window).length");
      const before = await keys();
      expect(await pageCall(p, "hands.view")).toEqual({ width: 1280, height: 720 });
      expect(await pageCall(p, "hands.scrollsPage", { x: 10, y: 10 })).toBe(true);
      const a = p.locator("#a");
      expect(await pageCall(a, "hands.boxWidth")).toBe(6);
      expect(await pageCall(a, "hands.hasFocus")).toBe(false);
      await a.focus();
      expect(await pageCall(a, "hands.hasFocus")).toBe(true);
      const h = await a.elementHandle();
      if (!h) throw new Error("no handle");
      expect(await pageCall(h, "hands.fieldPrint")).toBe("INPUT\u0000user\u0000a\u0000\u0000");
      expect(await pageCall(a, "hands.same", h, { timeout: 1_000 })).toBe(true);
      expect(await pageCall(p.locator("#host"), "hands.same", h)).toBe(false);
      expect(await keys()).toBe(before);
      await p.close();
    });

    it("main-world functions take the world flag in the right slot", async () => {
      const p = await b.newPage();
      await p.goto(url);
      const flip = ["hands.view", "hands.fieldPrint"] as const;
      for (const k of flip) PAGE_FNS[k].main = true;
      try {
        expect(await pageCall(p, "hands.view")).toEqual({ width: 1280, height: 720 });
        const a = p.locator("#a");
        expect(await pageCall(a, "hands.fieldPrint", undefined, { timeout: 1_000 })).toContain(
          "user",
        );
        const h = await a.elementHandle();
        if (!h) throw new Error("no handle");
        expect(await pageCall(h, "hands.fieldPrint")).toContain("user");
      } finally {
        for (const k of flip) PAGE_FNS[k].main = false;
        await p.close();
      }
    });

    it("walk JS runs in the main world: it sees the page's own globals", async () => {
      const p = await b.newPage();
      await p.addInitScript("window.siteVal = 7");
      await p.goto(url);
      expect(await pageRunData(p, "window.siteVal")).toBe(7);
      await p.close();
    });

    it("sees focus inside a shadow root", async () => {
      const p = await b.newPage();
      await p.setContent("<div id=host></div>");
      await p.locator("#host").evaluate((h) => {
        const r = h.attachShadow({ mode: "open" });
        r.innerHTML = "<input id=pw type=password>";
      });
      await p.locator("#pw").focus();
      expect(await pageCall(p.locator("#host"), "hands.hasFocus")).toBe(true);
      expect(await pageCall(p.locator("#pw"), "hands.hasFocus")).toBe(true);
      await p.close();
    });

    it("pageInit runs in the open document and each new one, once, unseen by the page", async () => {
      const p = await b.newPage();
      await p.goto(url);
      await pageInit(p, "hands.pointerDot");
      const dots = () => p.locator("div[style*='2147483647']").count();
      expect(await dots()).toBe(1);
      await p.goto(url);
      expect(await dots()).toBe(1);
      expect(await p.evaluate("typeof window.__handsDot")).toBe("undefined");
      await p.close();
    });
  });
}
