/** A model's or a learned click never pays: the words it refuses, and a bare "Continue" beside a card field. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commits, commitsOn } from "../src/browser/repair.js";
import { paymentGate } from "../src/gates/payment.js";

const SPENDS = [
  "Subscribe",
  "Upgrade now",
  "Add funds",
  "Top up",
  "Start free trial",
  "Check out",
] as const;

describe("commits", () => {
  it("refuses what the payment gate refuses (old code: only its own shorter list)", () => {
    for (const name of SPENDS) {
      expect(paymentGate("click", { name })).not.toBeNull();
      expect(commits({ role: "button", name }), name).toBe(true);
    }
    expect(commits({ testId: "add-funds" })).toBe(true);
    for (const name of ["Continue", "Not now", "Close", "Accept all"])
      expect(commits({ role: "button", name }), name).toBe(false);
  });
});

describe("commitsOn", () => {
  let browser: Browser;
  let page: Page;
  const button = (t: string) => `<button id=b>${t}</button>`;
  const server = createServer((q, r) =>
    r
      .writeHead(200, { "content-type": "text/html" })
      .end(q.url === "/field" ? "<input autocomplete=cc-number>" : "<input name=email>"),
  );
  let frames: string;
  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    frames = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
    page = await browser.newPage();
  }, 30_000);
  afterAll(async () => {
    await browser.close();
    server.close();
  });
  const on = async (html: string, hints = { id: "b" } as Parameters<typeof commitsOn>[1]) => {
    await page.setContent(html, { waitUntil: "load" });
    return commitsOn(page, hints, 2_000);
  };

  it("reads the payment words on the control too", async () => {
    for (const t of SPENDS) expect(await on(button(t)), t).toBe(true);
    expect(await on(button("Not now"))).toBe(false);
  });

  it("a bare Continue, Next or Confirm beside a card number field (old code: Continue passed)", async () => {
    const fields = [
      "<input autocomplete='section-a billing cc-number'>",
      "<input name=cardNumber>",
      "<input placeholder='Card number'>",
      `<iframe src="${frames}/field"></iframe>`,
    ];
    for (const f of fields)
      for (const t of ["Continue", "Next \u2192", "Confirm"])
        expect(await on(f + button(t)), `${f} ${t}`).toBe(true);
    // the words sit on an image, so only the hints say them
    const image = "<input type=image id=b alt=Continue>";
    expect(await on(fields[0] + image, { role: "button", name: "Continue" })).toBe(true);
  }, 30_000);

  it("passes with only a price, a hidden card field, or a label that says where it goes", async () => {
    expect(await on(`<p>Total $20.00</p>${button("Continue")}`)).toBe(false);
    expect(await on(`<iframe src="${frames}/mail"></iframe>${button("Next")}`)).toBe(false);
    expect(await on(`<input name=cardnumber hidden>${button("Continue")}`)).toBe(false);
    expect(await on(`<input name=cardnumber>${button("Back")}`)).toBe(false);
  }, 30_000);
});
