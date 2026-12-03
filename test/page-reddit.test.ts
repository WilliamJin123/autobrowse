// reddit.* page functions on reddit-shaped fixtures, in real Chromium (designs/2026-12-02-page-world.md slice 2)
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCall } from "../src/browser/page-world.js";

const HTML = `<!doctype html>
<div id=header><span class=user><a href="/user/wren_bot">wren_bot</a></span></div>
<shreddit-post id=t3_a1 post-title="Hi"><div slot=text-body><a><div class=md><p>Body</p></div></a></div></shreddit-post>
<shreddit-comment thingid=t1_c1 depth=0><div slot=comment><p>top</p></div></shreddit-comment>
<shreddit-comment thingid=t1_c2 depth=1><div slot=comment><p>reply</p></div></shreddit-comment>
<div class="thing comment" data-author=wren_bot data-fullname=t1_m1></div>
<div class="thing comment" data-author=other data-fullname=t1_o1></div>
<div class="thing comment" data-author=wren_bot id=thing_t1_m2></div>
<form id=compose>
  <span class="error USER_DOESNT_EXIST field-to">that user doesn't exist</span>
  <span class="error RATELIMIT field-ratelimit" style="display:none">later</span>
  <span class="error field-text"> </span>
  <span class=status></span><span class=status>your message has been delivered</span>
</form>`;

let b: Browser;
let p: Page;
beforeAll(async () => {
  b = await chromium.launch();
  p = await b.newPage();
  await p.setContent(HTML);
});
afterAll(() => b.close());

describe("reddit page functions", () => {
  it("signedIn", async () => {
    expect(await pageCall(p, "reddit.signedIn")).toBe("wren_bot");
  });
  it("mine: the signed-in account's comments, by fullname or id", async () => {
    expect(await pageCall(p, "reddit.mine")).toEqual(["t1_m1", "t1_m2"]);
  });
  it("thread: the post body inside its link, each comment", async () => {
    const t = await pageCall(p, "reddit.thread");
    expect(t.post).toEqual({
      attrs: { id: "t3_a1", "post-title": "Hi" },
      body: "<p>Body</p>",
    });
    expect(t.comments.map((c) => [c.attrs.thingid, c.body])).toEqual([
      ["t1_c1", "<p>top</p>"],
      ["t1_c2", "<p>reply</p>"],
    ]);
  });
  it("formErrors: shown and non-empty only", async () => {
    expect(await pageCall(p, "reddit.formErrors", "#compose")).toEqual([
      ["USER_DOESNT_EXIST", "that user doesn't exist", "to"],
    ]);
  });
  it("formStatus: the first non-empty line", async () => {
    expect(await pageCall(p, "reddit.formStatus", "#compose")).toBe(
      "your message has been delivered",
    );
  });
});
