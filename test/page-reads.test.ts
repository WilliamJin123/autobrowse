// answers.*, proof.*, learn.*, probe.* and doc.valueByLabel/jsonBody on fixtures, in real Chromium
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCall } from "../src/browser/page-world.js";

let b: Browser;
const on = async (html: string): Promise<Page> => {
  const p = await b.newPage();
  await p.setContent(html);
  return p;
};
beforeAll(async () => {
  b = await chromium.launch();
});
afterAll(() => b.close());

describe("answer readers", () => {
  it("chatgpt: the last assistant message, done when complete, its links; the wall", async () => {
    const p = await on(`<ul><li data-message-role=assistant>old</li>
      <li data-message-role=assistant data-message-complete>Wrens sing. <a href="https://w.example/">src</a></li></ul>
      <div role=dialog>Log in to keep chatting</div>`);
    expect(await pageCall(p, "answers.chatgpt")).toEqual({
      done: true,
      text: "Wrens sing. src",
      links: [["https://w.example/", "src"]],
      wall: "Log in to keep chatting",
    });
  });
  it("gemini: busy while Stop shows", async () => {
    const p = await on(
      `<model-response><message-content>Half an answer</message-content></model-response><button aria-label="Stop response">x</button>`,
    );
    expect(await pageCall(p, "answers.gemini")).toMatchObject({
      done: false,
      text: "Half an answer",
    });
  });
  it("perplexity: prose without citation chips; the sources tab's cards", async () => {
    const p =
      await on(`<main><div class=prose><p>Wrens eat insects.<span class=citation>1</span></p></div></main>
      <div role=tabpanel id=x-content-sources><a href="https://a.example/">A site<br>Title</a></div>`);
    expect(await pageCall(p, "answers.perplexityAnswer")).toBe("Wrens eat insects.");
    expect(await pageCall(p, "answers.perplexitySources")).toEqual([
      ["https://a.example/", "A site", "Title"],
    ]);
  });
});

describe("proof shot", () => {
  it("finds a comment by its text and the page title; uncovers a fixed banner", async () => {
    const p =
      await on(`<h1>The post</h1><article><p>Ask which step they drop at, then fix it.</p></article>
      <div id=cookie-banner style="position:fixed;bottom:0;left:0;width:100%;height:50px">cookies</div>`);
    const got = await pageCall(p, "proof.find", {
      ref: null,
      snippet: "ask which step they drop at",
    });
    expect(got.titleText).toBe("The post");
    expect(got.text).toBe("Ask which step they drop at, then fix it.");
    expect(got.comment?.w).toBeGreaterThan(0);
    await pageCall(p, "proof.uncover");
    expect(await p.locator("#cookie-banner").isVisible()).toBe(false);
  });
});

describe("learn", () => {
  it("list rows skip headers; a question's options; blanks", async () => {
    const p = await on(`<table><tr><th scope=col>Name</th><th>Due</th></tr>
      <tr><td><strong>Quiz 1</strong></td><td>Dec 5</td></tr></table>
      <form id=q><h2>Question 1</h2><fieldset><table>
        <tr><td><input type=radio id=o1 name=a></td><td><d2l-html-block html="&lt;p&gt;Yes&lt;/p&gt;"></d2l-html-block></td></tr>
        <tr><td><input type=radio id=o2 name=a checked></td><td><d2l-html-block html="No"></d2l-html-block></td></tr>
      </table></fieldset><h2>Question 2</h2><fieldset><input type=checkbox id=c1></fieldset></form>`);
    expect(await pageCall(p, "learn.listRows")).toEqual([{ name: "Quiz 1", cells: ["Dec 5"] }]);
    const body = p.locator("body");
    expect(await pageCall(body, "learn.options", 1)).toEqual([
      { id: "o1", type: "radio", checked: false, text: "Yes" },
      { id: "o2", type: "radio", checked: true, text: "No" },
    ]);
    expect(await pageCall(body, "learn.options", 9)).toBeNull();
    expect(await pageCall(body, "learn.blanks")).toBe(1);
  });
});

describe("doc and probe", () => {
  it("valueByLabel, jsonBody, look", async () => {
    const p = await on(`<label for=cid>Client ID</label><input id=cid value=abc>
      <div><label>Client secret</label><input value=s3></div>`);
    expect(await pageCall(p, "doc.valueByLabel", "client id")).toBe("abc");
    expect(await pageCall(p, "doc.valueByLabel", "client secret")).toBe("s3");
    expect(await pageCall(p, "doc.jsonBody")).toBeNull();
    const look = await pageCall(p, "probe.look");
    expect(look.userAgent).toMatch(/Chrome/);
    expect(look.screen.width).toBeGreaterThan(0);
    const j = await on(`<pre>{"ip":"1.2.3.4"}</pre>`);
    expect(await pageCall(j, "doc.jsonBody")).toEqual({ ip: "1.2.3.4" });
  });
});
