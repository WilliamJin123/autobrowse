// youtube.* page functions on a watch-page-shaped fixture, in real Chromium
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCall } from "../src/browser/page-world.js";

const HTML = `<!doctype html>
<div id=movie_player><button class=ytp-subtitles-button aria-pressed=false
  onclick="this.setAttribute('aria-pressed','true')">CC</button></div>
<div id=description-inline-expander><button id=expand>more</button></div>
<button onclick="document.body.insertAdjacentHTML('beforeend',
  '<ytd-transcript-segment-renderer><div class=segment-timestamp> 0:05 </div><div class=segment-text>hello\\n  there</div></ytd-transcript-segment-renderer>')">Show transcript</button>`;

let b: Browser;
let p: Page;
beforeAll(async () => {
  b = await chromium.launch();
  p = await b.newPage();
  await p.setContent(HTML);
});
afterAll(() => b.close());

describe("youtube page functions", () => {
  it("nudge: captions on, transcript opened; then segments read", async () => {
    expect(await pageCall(p, "youtube.nudge")).toEqual({
      ad: false,
      skip: false,
      seek: false,
      wall: false,
      captions: true,
      ccOn: true,
      rows: 0,
      open: true,
      unavailable: false,
    });
    expect(await pageCall(p, "youtube.nudge")).toMatchObject({ ccOn: true, rows: 1, open: false });
    expect(await pageCall(p, "youtube.segments")).toEqual([{ at: "0:05", text: "hello there" }]);
  });
});
