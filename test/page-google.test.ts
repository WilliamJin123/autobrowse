// google.* page functions on Search- and Maps-shaped fixtures, in real Chromium
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCall } from "../src/browser/page-world.js";

const SERP = `<!doctype html><div id=rso>
<div data-hveid=1><a href="https://a.example/x"><h3>First result</h3></a><cite>a.example › x</cite>
  <div class=VwiC3b>Dec 1, 2026 — The snippet words. Read more</div></div>
<div data-hveid=2><a href="https://b.example/"><h3>Second</h3></a><span class=VuuXrf>B Site</span></div>
</div>
<div data-text-ad><div role=heading>Ad title<br>more</div><a data-pcu="https://ad.example/,x" href="/aclk">x</a><cite>ad.example</cite></div>
<div data-q="what is a wren"></div><div data-q="what is a wren"></div>`;

const REVIEWS = `<!doctype html><h1>Cafe</h1><div role=tab>Overview</div><div role=tab>Reviews</div>
<div style="height:80px;overflow-y:auto"><div>
<div data-review-id=r1 aria-label="Ann"><div class=d4r55>Ann</div>
  <span role=img aria-label="5 stars"></span><span class=rsqaWe>2 weeks ago</span>
  <span class=wiI7pd>Great coffee</span>
  <button aria-label="See more" aria-expanded=false onclick="this.setAttribute('aria-expanded','true')">More</button>
  <div class=CDe7pd><span class=DZSIDd>1 week ago</span><span class=wiI7pd>Thanks!</span></div>
  <div data-review-id=nested></div></div>
<div style="height:400px"></div></div></div>`;

let b: Browser;
beforeAll(async () => {
  b = await chromium.launch();
});
afterAll(() => b.close());

describe("google page functions", () => {
  it("serp: results with snippet date, site and shown URL; ads; questions once", async () => {
    const p = await b.newPage();
    await p.setContent(SERP);
    const got = await pageCall(p, "google.serp");
    expect(got.overview).toBeNull();
    expect(got.results).toEqual([
      {
        title: "First result",
        href: "https://a.example/x",
        site: null,
        shown: "a.example › x",
        snippet: "The snippet words.",
        date: "Dec 1, 2026",
      },
      expect.objectContaining({ title: "Second", href: "https://b.example/", site: "B Site" }),
    ]);
    expect(got.ads).toEqual([
      { title: "Ad title", href: "https://ad.example/", shown: "ad.example" },
    ]);
    expect(got.questions).toEqual(["what is a wren"]);
    await p.close();
  });
  it("reviews: shown, count, see-more, each review with the owner's reply", async () => {
    const p = await b.newPage();
    await p.setContent(REVIEWS);
    expect(await pageCall(p, "google.reviewsShown")).toEqual({
      name: "Cafe",
      tabs: ["Overview", "Reviews"],
      signedOut: false,
    });
    expect(await pageCall(p, "google.reviewCount")).toBe(1);
    expect(await pageCall(p, "google.reviewsMore")).toBe(1);
    expect(await pageCall(p, "google.reviewsScroll")).toBe(1);
    expect(await pageCall(p, "google.reviews")).toEqual([
      {
        id: "r1",
        author: "Ann",
        authorUrl: null,
        starsLabel: "5 stars",
        text: "Great coffee",
        ago: "2 weeks ago",
        reply: { text: "Thanks!", ago: "1 week ago" },
      },
    ]);
    await p.close();
  });
});
