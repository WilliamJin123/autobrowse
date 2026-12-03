// x.* page functions on an x.com-shaped fixture, in real Chromium (designs/2026-12-02-page-world.md slice 2)
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCall } from "../src/browser/page-world.js";

const HTML = `<!doctype html>
<nav aria-label=Primary><a data-testid=AppTabBar_Profile_Link href="/wren_ai">Profile</a></nav>
<button data-testid=SideNav_AccountSwitcher_Button>Wren @wren_ai</button>
<script type="application/ld+json">{"@type":"ProfilePage"}</script>
<div role=tablist><div role=tab aria-selected=false>For you</div><div role=tab aria-selected=true> Following </div></div>
<main data-testid=primaryColumn>
  <article data-testid=tweet>
    <div data-testid=socialContext>Ann reposted</div>
    <div data-testid=User-Name>Bo @bo</div>
    <a href="/bo/status/1"><time datetime="2026-12-01T10:00:00.000Z">Dec 1</time></a>
    <div data-testid=tweetText>hello</div>
    <div data-testid=tweetPhoto><img src="https://pbs.twimg.com/media/a.jpg"></div>
    <div role=group aria-label="3 replies, 5 likes"></div>
  </article>
  <article data-testid=tweet><div data-testid=tweetText>bare</div></article>
  <div data-testid=UserCell>Cy @cy<a href="/cy">Cy</a><a href="https://t.co/x">ext</a></div>
</main>
<aside><div data-testid=UserCell>Side @side<a href="/side">s</a></div></aside>
<div data-testid=trend><div dir=ltr>1 · Trending</div><div dir=ltr>#Wren</div><div dir=ltr> </div><div dir=ltr>12K posts</div></div>
<div style="height:4000px"></div>`;

let b: Browser;
let p: Page;
beforeAll(async () => {
  b = await chromium.launch();
  p = await b.newPage();
  await p.setContent(HTML);
});
afterAll(() => b.close());

describe("x page functions", () => {
  it("rail", async () => {
    expect(await pageCall(p, "x.rail")).toEqual({ href: "/wren_ai", menu: "Wren @wren_ai" });
  });
  it("tweets", async () => {
    const t = await pageCall(p, "x.tweets");
    expect(t).toHaveLength(2);
    expect(t[0]).toEqual({
      user: "Bo @bo",
      text: "hello",
      time: "2026-12-01T10:00:00.000Z",
      href: "/bo/status/1",
      social: "Ann reposted",
      metrics: "3 replies, 5 likes",
      photos: ["https://pbs.twimg.com/media/a.jpg"],
    });
    expect(t[1]).toMatchObject({ user: "", text: "bare", time: null, href: null, photos: [] });
  });
  it("ldJson", async () => {
    expect(await pageCall(p, "x.ldJson")).toEqual(['{"@type":"ProfilePage"}']);
  });
  it("selectedTab", async () => {
    expect(await pageCall(p, "x.selectedTab")).toBe("Following");
  });
  it("userCells: main column only", async () => {
    const c = await pageCall(p, "x.userCells");
    expect(c).toHaveLength(1);
    expect(c[0]?.hrefs).toEqual(["/cy"]);
    expect(c[0]?.text).toContain("Cy @cy");
  });
  it("ownHandle", async () => {
    expect(await pageCall(p, "x.ownHandle")).toBe("wren_ai");
  });
  it("trendCells: blank lines dropped", async () => {
    expect(await pageCall(p, "x.trendCells")).toEqual([["1 · Trending", "#Wren", "12K posts"]]);
  });
  it("doc.toFoot", async () => {
    await pageCall(p, "doc.toFoot");
    await p.waitForFunction(() => scrollY > 1000);
  });
});
