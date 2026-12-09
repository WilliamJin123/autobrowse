import { describe, expect, it } from "vitest";
import { handleOf, instagramCreatePost } from "../src/browser/flows/instagram-create-post.js";
import { type Hints, namePattern } from "../src/browser/locate.js";
import { BROWSER_FLOWS } from "../src/engine/browser-service.js";
import { instagram } from "../src/sites/instagram.js";
import { fakePage } from "./auth-fakes.js";

const line = (a: { op: { kind: string }; hints: Hints }) =>
  `${a.op.kind} ${a.hints.name ?? a.hints.css}`;
const RAIL = '<a href="/wrenautomation/"><img alt="wrenautomation\'s profile picture"></a>';

describe("instagram/create-post", () => {
  it("is the web-post route's browser leg, told which account it posts as", () => {
    const route = instagram.routes.find((r) => r.path === "/web/posts");
    expect(route?.browser?.flow).toBe("instagram/create-post");
    expect(route?.irreversible).toBe(true);
    expect(
      route?.browser?.input?.({ file: "/tmp/a.png" }, (n) =>
        n === "INSTAGRAM_ACCOUNT" ? "wrenautomation" : undefined,
      ),
    ).toEqual({ file: "/tmp/a.png", account: "wrenautomation" });
    expect(BROWSER_FLOWS["instagram/create-post"]).toBe(instagramCreatePost);
  });

  it("takes images only: a video goes by meta's resumable upload", () => {
    const route = instagram.routes.find((r) => r.path === "/web/posts");
    expect(route?.request.safeParse({ file: "/tmp/a.png" }).success).toBe(true);
    for (const file of ["/tmp/r.mp4", "https://s.test/r.MOV?sig=1"])
      expect(route?.request.safeParse({ file }).success).toBe(false);
  });

  it("the rail link's pattern matches its narrow, wide (label glued on) and spaced names", async () => {
    const { fp, acts } = fakePage({ present: () => false, url: "https://www.instagram.com/" });
    fp.html = async () => RAIL;
    await instagramCreatePost
      .run(fp, { file: "/tmp/a.png", account: "wrenautomation" })
      .catch(() => null);
    const rail = namePattern(String(acts[0]?.hints.name)) as RegExp;
    for (const name of ["New post", "New postCreate", "New post Create"])
      expect(rail.test(name)).toBe(true);
  });

  it("the rail opens the composer: walks its dialogs and answers with the new post's link", async () => {
    let shared = false;
    const { fp, acts } = fakePage({
      text: ["", "", "", "", "Your post has been shared."],
      present: () => true,
      url: "https://www.instagram.com/",
      onAct: (n) => {
        if (n === 6) shared = true;
      },
    });
    fp.html = async () =>
      shared
        ? `${RAIL}<a href="/p/NEW/">new</a><a href="/p/OLD/">old</a>`
        : `${RAIL}<a href="/p/OLD/">old</a>`;
    const out = await instagramCreatePost.run(fp, {
      file: "/tmp/a.png",
      caption: "hello",
      account: "wrenautomation",
    });
    expect(acts.map(line)).toEqual([
      "click /^new post/i",
      "upload div[role=dialog] input[type=file]",
      "click /^next$/i",
      "click /^next$/i",
      "fill /add a caption/i",
      "click /^share$/i",
    ]);
    expect(out).toEqual({ url: "https://www.instagram.com/p/NEW/" });
  });

  it("the rail opens a menu: picks Post, then the composer", async () => {
    let opened = false;
    let shared = false;
    const { fp, acts } = fakePage({
      text: ["", "", "", "", "", "Your post has been shared."],
      present: (h) => opened || !String(h.css ?? "").includes("Create new post"),
      url: "https://www.instagram.com/",
      onAct: (n) => {
        if (n === 2) opened = true;
        if (n === 7) shared = true;
      },
    });
    fp.html = async () =>
      shared
        ? `${RAIL}<a href="/p/NEW/">new</a><a href="/p/OLD/">old</a>`
        : `${RAIL}<a href="/p/OLD/">old</a>`;
    const out = await instagramCreatePost.run(fp, {
      file: "/tmp/a.png",
      caption: "hello",
      account: "wrenautomation",
    });
    expect(acts.map(line)).toEqual([
      "click /^new post/i",
      'click a:has(svg[aria-label="Post"])',
      "upload div[role=dialog] input[type=file]",
      "click /^next$/i",
      "click /^next$/i",
      "fill /add a caption/i",
      "click /^share$/i",
    ]);
    expect(out).toEqual({ url: "https://www.instagram.com/p/NEW/" });
  });

  it("refuses when the profile is signed in as another account", async () => {
    const { fp, acts } = fakePage({ text: [""], present: () => true });
    fp.html = async () => RAIL;
    await expect(
      instagramCreatePost.run(fp, { file: "/tmp/a.png", account: "someoneelse" }),
    ).rejects.toThrow(/posts as @wrenautomation/);
    expect(acts).toEqual([]);
  });

  it("signed out: reloads a while, then asks a person, and clicks nothing on the login page", async () => {
    const { fp, acts } = fakePage({ text: [""], present: () => true });
    fp.html = async () => "<p>Log into Instagram</p>";
    await expect(
      instagramCreatePost.run(fp, { file: "/tmp/a.png", account: "instagram@lana2" }),
    ).rejects.toThrow(/login page/);
    expect(acts).toEqual([]);
  });

  it("reads the handle through the rail's nested markup (2026-12)", async () => {
    const { fp, acts } = fakePage({ text: [""], present: () => true });
    fp.html = async () =>
      '<a href="/wrenautomation/" role="link"><div><div><span><img alt="wrenautomation\'s profile picture"></span></div></div></a>';
    await expect(
      instagramCreatePost.run(fp, { file: "/tmp/a.png", account: "someoneelse" }),
    ).rejects.toThrow(/posts as @wrenautomation/);
    expect(acts).toEqual([]);
  });

  it("no handle on the page but no login form: goes on to the rail", async () => {
    const { fp, acts } = fakePage({ text: [""], present: () => false });
    fp.html = async () => "<main>feed</main>";
    await instagramCreatePost.run(fp, { file: "/tmp/a.png" }).catch(() => null);
    expect(acts.map(line)[0]).toBe("click /^new post/i");
  });

  it("signed out for a beat: the reload finds the rail and the run goes on", async () => {
    const { fp, acts } = fakePage({ text: [""], present: () => false });
    let loads = 0;
    const open = fp.open.bind(fp);
    fp.open = async (u: string) => {
      loads += 1;
      return open(u);
    };
    fp.html = async () => (loads > 1 ? RAIL : "<p>Log into Instagram</p>");
    await instagramCreatePost.run(fp, { file: "/tmp/a.png" }).catch(() => null);
    expect(acts.map(line)[0]).toBe("click /^new post/i");
  });

  it("takes a profile pick (instagram@label) as no handle: the rail names the account", async () => {
    expect(handleOf("instagram@lana2")).toBeUndefined();
    expect(handleOf("@wrenautomation")).toBe("wrenautomation");
    let shared = false;
    const { fp } = fakePage({
      text: ["", "", "", "", "Your post has been shared."],
      present: () => true,
      url: "https://www.instagram.com/",
      onAct: (n) => {
        if (n === 5) shared = true;
      },
    });
    fp.html = async () =>
      shared
        ? `${RAIL}<a href="/lanaleedsxo/p/NEW/">new</a><a href="/lanaleedsxo/p/OLD/">old</a>`
        : `${RAIL}<a href="/lanaleedsxo/p/OLD/">old</a>`;
    const out = await instagramCreatePost.run(fp, {
      file: "/tmp/a.png",
      account: "instagram@lana2",
    });
    expect(out).toEqual({ url: "https://www.instagram.com/p/NEW/" });
  });

  it("hands over when the composer never opens, before any upload", async () => {
    const { fp, acts } = fakePage({ text: [""], present: (h) => !/dialog/.test(String(h.css)) });
    fp.html = async () => RAIL;
    await expect(instagramCreatePost.run(fp, { file: "/tmp/a.png" })).rejects.toThrow(
      /composer did not open/,
    );
    expect(acts.map(line)).toEqual(["click /^new post/i", 'click a:has(svg[aria-label="Post"])']);
  });
});
