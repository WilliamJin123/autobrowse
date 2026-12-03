// doc.* page functions (src/page/doc.ts), shared by every site's flows, in real Chromium
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCall } from "../src/browser/page-world.js";

const HTML = `<!doctype html>
<meta name=description content="12 Followers, 3 Following, 4 Posts">
<main><a href="/p/AbC/">p</a><a href="/reel/XyZ/">r</a><a>none</a></main>
<script type="application/json">{"mediaData":1}</script>
<script type="application/json">{"other":2}</script>
<script data-sjs>{"shortcode__web_info":3}</script>
<div style="height:3000px"></div><div class=tile>last</div><div style="height:3000px"></div>`;

let b: Browser;
let p: Page;
beforeAll(async () => {
  b = await chromium.launch();
  p = await b.newPage();
  await p.route("https://example.test/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: HTML,
      headers: { "set-cookie": "ds_user_id=4242; Path=/" },
    }),
  );
  await p.goto("https://example.test/");
});
afterAll(() => b.close());

describe("doc page functions", () => {
  it("hrefs: as written, empty when none", async () => {
    expect(await pageCall(p, "doc.hrefs", "main a")).toEqual(["/p/AbC/", "/reel/XyZ/", ""]);
  });
  it("scripts: those that hold a needle; all when none given", async () => {
    const sel = 'script[type="application/json"]';
    expect(await pageCall(p, "doc.scripts", { sel, has: ['"mediaData"'] })).toEqual([
      '{"mediaData":1}',
    ]);
    expect(await pageCall(p, "doc.scripts", { sel, has: [] })).toHaveLength(2);
  });
  it("cookie and meta", async () => {
    expect(await pageCall(p, "doc.cookie", "ds_user_id")).toBe("4242");
    expect(await pageCall(p, "doc.cookie", "nope")).toBeNull();
    expect(await pageCall(p, "doc.meta", "description")).toBe("12 Followers, 3 Following, 4 Posts");
    expect(await pageCall(p, "doc.meta", "nope")).toBe("");
  });
  it("lastInView and toFoot scroll", async () => {
    expect(await pageCall(p, "doc.lastInView", ".tile")).toBe(1);
    await p.waitForFunction(() => scrollY > 2000);
    await pageCall(p, "doc.toFoot");
    await p.waitForFunction(() => scrollY > 3500);
  });
});
