import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { digest, hintsFor } from "../src/agent/digest.js";
import { ariaWithFrames, captchaInView, withFrame } from "../src/browser/frames.js";
import { HUMAN_PACE, handsFor } from "../src/browser/human/index.js";
import { pageBoxes } from "../src/browser/layout.js";
import { locate } from "../src/browser/locate.js";
import { snapshotPage } from "../src/browser/repair.js";
import { marksFor } from "../src/explore/marks.js";

describe("iframes in the outline", () => {
  it("shows a nested cross-site checkbox with a ref whose hints reach it, and a paced hand ticks it", async () => {
    // Two hosts, two sites: the inner frame is out of process, like a captcha.
    const srv = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      if (req.url === "/outer")
        res.end(`<iframe id="captcha-internal" width="340" height="120" src="http://127.0.0.1:${port}/anchor"></iframe>
          <iframe title="hidden" style="visibility:hidden" src="about:blank"></iframe>`);
      else if (req.url === "/anchor")
        res.end(
          `<iframe title="reCAPTCHA" width="300" height="80" src="http://localhost:${port}/box"></iframe>`,
        );
      else
        res.end(
          `<span role="checkbox" aria-checked="false" tabindex="0" aria-label="I'm not a robot"
            onclick="this.setAttribute('aria-checked','true')" style="display:inline-block;width:24px;height:24px;border:1px solid"></span>`,
        );
    }).listen(0);
    const port = (srv.address() as AddressInfo).port;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://localhost:${port}/outer`);
      await page.frameLocator("iframe#captcha-internal").locator("iframe").waitFor();
      const aria = await ariaWithFrames(page);
      const d = digest(aria);
      expect(d.text).toContain("iframe:");
      const box = d.refs.find((r) => r.role === "checkbox");
      expect(box?.frame).toBe(
        'iframe#captcha-internal >> internal:control=enter-frame >> iframe[title="reCAPTCHA"]',
      );
      const target = locate(page, hintsFor(box as NonNullable<typeof box>));
      await handsFor({ ...HUMAN_PACE, think: [0, 1] }).click(target, { timeout: 5_000 });
      expect(await target.getAttribute("aria-checked")).toBe("true");
    } finally {
      await browser.close();
      srv.close();
    }
  });

  it("a target the page lacks is found in a card provider's iframe, and left alone otherwise", async () => {
    const srv = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      if (req.url === "/pay")
        res.end(`<label>Name <input></label>
          <iframe id="braintree-hosted-field-number" width="300" height="60" src="http://localhost:${port}/field"></iframe>`);
      else res.end(`<input aria-label="Credit Card Number">`);
    }).listen(0);
    const port = (srv.address() as AddressInfo).port;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${port}/pay`);
      await page.frameLocator("iframe").locator("input").waitFor();
      const card = await withFrame(page, { role: "textbox", name: "Credit Card Number" });
      expect(card.frame).toBe("iframe#braintree-hosted-field-number");
      await locate(page, card).fill("4242");
      expect(await locate(page, card).inputValue()).toBe("4242");
      // On the page itself: no frame added. Nowhere: unchanged, so the miss says what was asked.
      expect(await withFrame(page, { role: "textbox", name: "Name" })).toEqual({
        role: "textbox",
        name: "Name",
      });
      expect(await withFrame(page, { role: "button", name: "Pay" })).toEqual({
        role: "button",
        name: "Pay",
      });
    } finally {
      await browser.close();
      srv.close();
    }
  });
  it("a 3-D Secure code box four cross-origin frames down is found, and found while the frames still load", async () => {
    let port = 0;
    const srv = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      const frame = (host: string, path: string, title: string) =>
        `<iframe title="${title}" width="360" height="200" src="http://${host}:${port}${path}"></iframe>`;
      // Each frame sits on the other host: two sites, so out of process like a bank's ACS.
      if (req.url === "/pay") res.end(`<h1>Checkout</h1>${frame("127.0.0.1", "/a", "3ds")}`);
      else if (req.url === "/a") res.end(frame("localhost", "/b", "acs"));
      else if (req.url === "/b") res.end(frame("127.0.0.1", "/c", "bank"));
      else if (req.url === "/c") res.end(frame("localhost", "/d", "challenge"));
      else res.end(`<label>Confirmation code <input></label>`);
    }).listen(0);
    port = (srv.address() as AddressInfo).port;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://localhost:${port}/pay`);
      // No wait for the frames: the search gives them the time it is told to.
      const box = await withFrame(page, { role: "textbox", name: "Confirmation code" }, 5_000);
      expect(box.frame?.split(">> internal:control=enter-frame >>")).toHaveLength(4);
      await locate(page, box).fill("123456");
      expect(await locate(page, box).inputValue()).toBe("123456");
      // No wait asked, nothing found yet: the hints come back as they were.
      const none = await withFrame(page, { role: "button", name: "Pay" });
      expect(none).toEqual({ role: "button", name: "Pay" });
    } finally {
      await browser.close();
      srv.close();
    }
  });
});

describe("marks in iframes", () => {
  it("numbers a cross-site frame's control in page order, skips one under a dialog, and acts through the frame", async () => {
    const srv = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      if (req.url === "/outer")
        res.end(`<button style="display:block;margin-top:100px">Top</button>
          <iframe id="widget" style="display:block" width="300" height="80" src="http://127.0.0.1:${port}/box"></iframe>
          <button>Bottom</button>
          <iframe id="covered" style="display:block" width="300" height="80" src="http://127.0.0.1:${port}/box"></iframe>
          <div style="position:absolute;left:0;top:232px;width:400px;height:120px;background:#fff">dialog</div>`);
      else
        res.end(`<span role="checkbox" aria-checked="false" tabindex="0" aria-label="Agree"
          onclick="this.setAttribute('aria-checked','true')" style="display:inline-block;width:24px;height:24px;border:1px solid"></span>`);
    }).listen(0);
    const port = (srv.address() as AddressInfo).port;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://localhost:${port}/outer`);
      await page.frameLocator("iframe#widget").getByRole("checkbox").waitFor();
      const marks = marksFor();
      const { marks: taken } = await marks.take(page, async () => "shot.png");
      // Out of process, offset by the frame's box; the covered frame's control has no mark.
      expect(taken.map((m) => m.name)).toEqual(["Top", "Agree", "Bottom"]);
      const hints = await marks.hints(page, 2);
      expect(hints).toMatchObject({ role: "checkbox", name: "Agree", frame: "iframe#widget" });
      const target = locate(page, hints);
      await target.click();
      expect(await target.getAttribute("aria-checked")).toBe("true");
    } finally {
      await browser.close();
      srv.close();
    }
  });

  it("places a card number two cross-site frames down, through a mark and under a covering label (WA-1235)", async () => {
    const srv = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      if (req.url === "/checkout")
        res.end(`<div role="dialog" aria-label="Add Payment" style="position:relative">
          <iframe id="payments" style="display:block;border:0" width="420" height="200" src="http://127.0.0.1:${port}/payments"></iframe>
          <iframe title="reCAPTCHA" width="300" height="80" src="http://127.0.0.1:${port}/recaptcha/api2/anchor?k=x"></iframe>
          </div>`);
      else if (req.url?.startsWith("/recaptcha/")) res.end("<span>I'm not a robot</span>");
      else if (req.url === "/payments")
        res.end(`<div style="position:relative;width:400px;height:60px">
          <iframe title="Card Number Input" style="position:absolute;inset:0;border:0" width="400" height="60" src="http://localhost:${port}/number"></iframe>
          <div style="position:absolute;inset:0;padding:4px">Card number</div></div>`);
      else res.end(`<input aria-label="Card Number Input" style="width:380px;height:40px">`);
    }).listen(0);
    const port = (srv.address() as AddressInfo).port;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://localhost:${port}/checkout`);
      const number = page
        .frameLocator("iframe#payments")
        .frameLocator('iframe[title="Card Number Input"]')
        .getByRole("textbox");
      await number.waitFor();
      // The label over the frame covers the input: the mark is still read, the paste still lands.
      const hints = await withFrame(page, { role: "textbox", name: "Card Number Input" }, 2_000);
      expect(hints.frame?.split(">> internal:control=enter-frame >>")).toHaveLength(2);
      const hands = handsFor({ ...HUMAN_PACE, think: [0, 1] });
      await hands.paste(locate(page, hints), "4111111111111111", { timeout: 5_000 });
      expect(await number.inputValue()).toBe("4111111111111111");
      const marks = marksFor();
      const { marks: taken } = await marks.take(page, async () => "shot.png");
      const n = taken.find((m) => m.name === "Card Number Input")?.n;
      expect(n).toBeDefined();
      expect((await marks.hints(page, n as number)).frame).toBe(hints.frame);
      expect(await captchaInView(page)).toBe('iframe[title="reCAPTCHA"]');
    } finally {
      await browser.close();
      srv.close();
    }
  });
});

describe("marks drawn where the control is now", () => {
  it("a control that moved between the find and the draw gets its box at the new place", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
      await page.setContent(
        `<button id="b" style="position:fixed;left:20px;top:30px;width:100px;height:40px">Solve</button>`,
      );
      const marks = marksFor();
      // the clean shot runs between the find and the draw: an animated panel moves the button then
      const { boxes } = await marks.take(
        page,
        async () => "shot.png",
        () =>
          page.evaluate(() => {
            const b = document.getElementById("b") as HTMLElement;
            b.style.left = "300px";
            b.style.top = "200px";
          }),
      );
      expect(boxes).toEqual([{ x: 300, y: 200, w: 100, h: 40 }]);
    } finally {
      await browser.close();
    }
  });
});

describe("frames in snapshot and text", () => {
  it("lists a nested cross-site frame's controls under its chain, and lays out frame text where it shows", async () => {
    const srv = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      if (req.url === "/pay")
        res.end(
          `<h1>Checkout</h1><iframe title="3DS" width="360" height="160" style="margin-top:200px" src="http://127.0.0.1:${port}/acs"></iframe>`,
        );
      else if (req.url === "/acs")
        res.end(
          `<p>Bank check</p><iframe title="challenge" width="320" height="80" src="http://localhost:${port}/code"></iframe>`,
        );
      else
        res.end(`<label>Code <input></label><button>Submit code</button><p>Due $42.00</p>
          <p style="margin-top:400px">Scrolled away</p>`);
    }).listen(0);
    const port = (srv.address() as AddressInfo).port;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://localhost:${port}/pay`);
      await page.frameLocator('iframe[title="3DS"]').locator("iframe").waitFor();
      const chain =
        'iframe[title="3DS"] >> internal:control=enter-frame >> iframe[title="challenge"]';
      await page
        .frameLocator('iframe[title="3DS"]')
        .frameLocator('iframe[title="challenge"]')
        .getByRole("button")
        .waitFor();
      const rows = (await snapshotPage(page)).split("\n");
      const at = rows.indexOf(`frame ${JSON.stringify(chain)}:`);
      expect(at).toBeGreaterThan(-1);
      expect(rows.slice(at + 1)).toContain("  button text=Submit code");
      const boxes = await pageBoxes(page);
      const due = boxes.find((b) => b.t === "Due $42.00");
      // under the 200 px margin, inside both frames
      expect(due?.y).toBeGreaterThan(200);
      expect(boxes.some((b) => b.t === "Bank check")).toBe(true);
      expect(boxes.some((b) => b.t === "Scrolled away")).toBe(false);
    } finally {
      await browser.close();
      srv.close();
    }
  });
});
