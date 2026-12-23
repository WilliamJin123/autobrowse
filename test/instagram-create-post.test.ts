import { describe, expect, it } from "vitest";
import { handleOf, instagramCreatePost } from "../src/browser/flows/instagram-create-post.js";
import { type Hints, namePattern } from "../src/browser/locate.js";
import { BROWSER_FLOWS } from "../src/engine/browser-service.js";
import { instagram } from "../src/sites/instagram.js";
import { fakePage } from "./auth-fakes.js";

const line = (a: { op: { kind: string }; hints: Hints }) =>
  `${a.op.kind} ${a.hints.name ?? a.hints.css}`;
const POST = 'press a:has(svg[aria-label="Post"])';
/** The rail with no "Post" entry until a menu is opened. */
const noPost = (h: Hints) => !String(h.css ?? "").includes('aria-label="Post"');
const LOGIN = 'input[name="username"]';

/** A signed-in page: the rail names `who`, the profile grid holds `posts`, no login form. */
function page(
  script: Parameters<typeof fakePage>[0] & { who?: string | null; posts?: () => string[] },
) {
  const made = fakePage({ ...script, present: (h) => h.css !== LOGIN && script.present(h) });
  made.fp.page = {
    on() {},
    off() {},
    evaluate: async (_fn: unknown, sel: string) => {
      const who = script.who === undefined ? "wrenautomation" : script.who;
      if (sel.startsWith("main ")) return script.posts?.() ?? ["/p/OLD/"];
      return who ? [`/${who}/`] : [];
    },
  } as unknown as typeof made.fp.page;
  return made;
}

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
    const { fp, acts } = page({ text: [""], present: noPost, url: "https://www.instagram.com/" });
    await instagramCreatePost
      .run(fp, { file: "/tmp/a.png", account: "wrenautomation" })
      .catch(() => null);
    const rail = namePattern(String(acts[0]?.hints.name)) as RegExp;
    for (const name of ["New post", "New postCreate", "New post Create"])
      expect(rail.test(name)).toBe(true);
  });

  const steps = [
    "upload div[role=dialog] input[type=file]",
    "click /^next$/i",
    "click /^next$/i",
    "fill /add a caption/i",
    "click /^share$/i",
  ];
  const fresh = { url: "https://www.instagram.com/p/NEW/" };
  const run = async (
    present: (h: Hints, n: number) => boolean,
    input: Record<string, unknown> = {},
    text = "",
  ) => {
    let n = 0;
    let done = false;
    const { fp, acts } = page({
      text: [text],
      posts: () => (done ? ["/p/NEW/", "/p/OLD/"] : ["/p/OLD/"]),
      present: (h) => present(h, n),
      url: "https://www.instagram.com/",
      onAct: (i) => {
        n = i;
      },
    });
    const share = fp.act.bind(fp);
    fp.act = async (op, hints, o) => {
      await share(op, hints, o);
      if (String(hints.name) === "/^share$/i") done = true;
    };
    fp.text = async () => (done ? "Your post has been shared." : text);
    const out = await instagramCreatePost.run(fp, {
      file: "/tmp/a.png",
      caption: "hello",
      account: "wrenautomation",
      ...input,
    });
    return { out, acts: acts.map(line) };
  };

  it("the rail's Post opens the composer: walks its dialogs, answers the new post's link", async () => {
    const got = await run(() => true);
    expect(got.acts).toEqual([POST, ...steps]);
    expect(got.out).toEqual(fresh);
  });

  it("an older rail: New post opens the composer", async () => {
    const got = await run((h) => noPost(h));
    expect(got.acts).toEqual(["press /^new post/i", ...steps]);
  });

  it("an older rail: New post opens a menu, then its Post", async () => {
    const composer = (h: Hints) => String(h.css ?? "").includes("Create new post");
    const got = await run((h, n) => {
      if (n === 0) return noPost(h) && !composer(h);
      return n > 1 || !composer(h);
    });
    expect(got.acts).toEqual(["press /^new post/i", POST, ...steps]);
  });

  it("once: a newest post with the caption is the answer, and nothing is clicked", async () => {
    const got = await run(
      () => true,
      { once: true, caption: "picnic  \u{2615}\uFE0F" },
      "a picnic \u{2615}",
    );
    expect(got.acts).toEqual([]);
    expect(got.out).toEqual({ url: "https://www.instagram.com/p/OLD/" });
  });

  it("once: no post with the caption, so it posts", async () => {
    const got = await run(() => true, { once: true }, "other words");
    expect(got.acts).toEqual([POST, ...steps]);
  });

  it("once: a post that cannot be read stops the run before any click", async () => {
    await expect(run((h) => h.css !== "main time", { once: true })).rejects.toThrow(/cannot read/);
  });

  it("refuses when the profile is signed in as another account", async () => {
    const { fp, acts } = page({ text: [""], present: () => true });
    await expect(
      instagramCreatePost.run(fp, { file: "/tmp/a.png", account: "someoneelse" }),
    ).rejects.toThrow(/posts as @wrenautomation/);
    expect(acts).toEqual([]);
  });

  it("signed out: reloads a while, then asks a person, and clicks nothing on the login page", async () => {
    const { fp, acts } = fakePage({ text: [""], present: (h) => h.css === LOGIN });
    await expect(
      instagramCreatePost.run(fp, { file: "/tmp/a.png", account: "instagram@lana2" }),
    ).rejects.toThrow(/login page/);
    expect(acts).toEqual([]);
  });

  it("no handle on the page but no login form: goes on to the rail", async () => {
    const { fp, acts } = page({ text: [""], who: null, present: noPost });
    await instagramCreatePost.run(fp, { file: "/tmp/a.png" }).catch(() => null);
    expect(acts.map(line)[0]).toBe("press /^new post/i");
  });

  it("once: no account name on the page stops the run", async () => {
    const { fp, acts } = page({ text: [""], who: null, present: () => true });
    await expect(
      instagramCreatePost.run(fp, { file: "/tmp/a.png", caption: "x", once: true }),
    ).rejects.toThrow(/does not name the account/);
    expect(acts).toEqual([]);
  });

  it("once: posts counted but none read stops the run", async () => {
    const { fp, acts } = page({ text: ["4 posts"], posts: () => [], present: () => true });
    await expect(
      instagramCreatePost.run(fp, { file: "/tmp/a.png", caption: "x", once: true }),
    ).rejects.toThrow(/cannot read the profile/);
    expect(acts).toEqual([]);
  });

  it("signed out for a beat: the reload finds the rail and the run goes on", async () => {
    let loads = 0;
    const { fp, acts } = page({ text: [""], present: noPost });
    const open = fp.open.bind(fp);
    fp.open = async (u: string) => {
      loads += 1;
      return open(u);
    };
    const has = fp.has.bind(fp);
    fp.has = async (h, ms) => (h.css === LOGIN ? loads < 2 : has(h, ms));
    await instagramCreatePost.run(fp, { file: "/tmp/a.png" }).catch(() => null);
    expect(acts.map(line)[0]).toBe("press /^new post/i");
  });

  it("takes a profile pick (instagram@label) as no handle: the rail names the account", async () => {
    expect(handleOf("instagram@lana2")).toBeUndefined();
    expect(handleOf("@wrenautomation")).toBe("wrenautomation");
    let shared = false;
    const { fp } = page({
      text: ["", "", "", "Your post has been shared."],
      who: "lanaleedsxo",
      posts: () => (shared ? ["/lanaleedsxo/p/NEW/", "/lanaleedsxo/p/OLD/"] : ["/p/OLD/"]),
      present: () => true,
      url: "https://www.instagram.com/",
      onAct: (n) => {
        if (n === 5) shared = true;
      },
    });
    const out = await instagramCreatePost.run(fp, {
      file: "/tmp/a.png",
      account: "instagram@lana2",
    });
    expect(out).toEqual({ url: "https://www.instagram.com/p/NEW/" });
  });

  it("hands over when the composer never opens, before any upload", async () => {
    const { fp, acts } = page({
      text: [""],
      present: (h) => noPost(h) && !/dialog/.test(String(h.css)),
    });
    await expect(instagramCreatePost.run(fp, { file: "/tmp/a.png" })).rejects.toThrow(
      /composer did not open/,
    );
    expect(new Set(acts.map(line))).toEqual(new Set(["press /^new post/i"]));
  });
});
