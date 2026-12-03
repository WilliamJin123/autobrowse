// dialog.*, threads.*, instagram.*, tiktok.* and the newer doc.* page functions, in real Chromium
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCall } from "../src/browser/page-world.js";

const HTML = `<!doctype html>
<a href="/@me">Profile</a><a href="/@x"><span style="display:none">Profile</span></a>
<a class=v href="/video/1">v</a><span class=v>no link</span>
<script id=data>{"a":1}</script>
<input type=checkbox id=hid style="display:none" onclick="window.hit=(window.hit||0)+1">
<button id=go aria-disabled=true>Post</button><button id=ok>Post</button>
<div aria-label="Read or add comments 12 comments"></div>
<section role=dialog><h2>Followers</h2></section>
<section role=dialog><h2>Following</h2>
  <div class=list style="height:60px;overflow-y:auto">
    <div><a href="/@ann"><b>Ann</b></a> <span>ann</span></div>
    <div><a href="/@bo">Bo</a></div>
    <div style="height:400px"></div>
  </div>
</section>
<div data-pressable-container><a href="/@bo/post/C1">p</a><time datetime="2026-12-01T00:00:00Z"></time>
  <span dir=auto>Bo</span><span dir=auto>1h</span><span dir=auto>hello</span>
  <div role=button><svg><title>Like</title></svg>4</div></div>
<main><div class=c style="height:50px;overflow-y:auto"><div style="height:300px"></div></div></main>`;

let b: Browser;
let p: Page;
beforeAll(async () => {
  b = await chromium.launch();
  p = await b.newPage();
  await p.setContent(HTML);
});
afterAll(() => b.close());

describe("social page functions", () => {
  it("doc.hrefByText: shown text or all of it", async () => {
    const sel = 'a[href^="/@"]';
    expect(await pageCall(p, "doc.hrefByText", { sel, text: "Profile", shown: true })).toBe("/@me");
    expect(
      await pageCall(p, "doc.hrefByText", { sel: 'a[href="/@x"]', text: "Profile", shown: false }),
    ).toBe("/@x");
  });
  it("doc.links, textById, attr, clickById, enabled", async () => {
    const links = await pageCall(p, "doc.links", ".v");
    expect(links[0]).toMatch(/\/video\/1$/);
    expect(links[1]).toBe("");
    expect(await pageCall(p, "doc.textById", "data")).toBe('{"a":1}');
    expect(
      await pageCall(p, "doc.attr", { sel: '[aria-label^="Read or add"]', name: "aria-label" }),
    ).toBe("Read or add comments 12 comments");
    await pageCall(p, "doc.clickById", "hid");
    expect(await p.evaluate("window.hit")).toBe(1);
    expect(await pageCall(p.locator("#go"), "doc.enabled")).toBe(false);
    expect(await pageCall(p.locator("#ok"), "doc.enabled")).toBe(true);
  });
  it("dialog.rows: the matching dialog's handles with their row text", async () => {
    const rows = await pageCall(p, "dialog.rows", {
      sel: "section[role=dialog]",
      text: "Following",
    });
    expect(rows.map(([h]) => h)).toEqual(["/@ann", "/@bo"]);
    expect(rows[0]?.[1]).toMatch(/Ann\s+ann/);
  });
  it("dialog.scroll: the list box to its end", async () => {
    await pageCall(p, "dialog.scroll", {
      dialog: { sel: "section[role=dialog]", text: "Following" },
      box: ".list",
    });
    expect(await p.locator(".list").evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  });
  it("threads.cards", async () => {
    expect(await pageCall(p, "threads.cards")).toEqual([
      expect.objectContaining({
        post: "/@bo/post/C1",
        at: "2026-12-01T00:00:00Z",
        spans: ["Bo", "1h", "hello"],
        counts: { Like: "4" },
      }),
    ]);
  });
  it("instagram.scrollComments and tiktok.scrollComments", async () => {
    expect(await pageCall(p, "instagram.scrollComments")).toBe(true);
    expect(await p.locator("main .c").evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    expect(await pageCall(p, "tiktok.scrollComments")).toBe(false);
  });
});
