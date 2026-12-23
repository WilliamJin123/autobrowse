/**
 * A post from a local file, which the API cannot do: publishing through
 * graph.instagram.com wants the media at a public URL, and a file on this
 * machine has none. Mapped 2026-09-22 in headless explore on
 * instagram.com: the rail's create entry (see `openComposer`) opens the
 * composer, and the composer is four dialogs —
 * "Create new post" (a file input behind "Select from computer"), "Crop"
 * (Next), "Edit" (the filters, Next), then "Create new post" again with
 * the caption box and Share. Share is the irreversible act; the route
 * says so, and a run that is not approved stops before it.
 */
import { defineFlow, type FlowPage } from "../flow.js";
import type { Hints } from "../locate.js";
import { pageCall } from "../page-world.js";

export interface CreatePostInput {
  /** A local image or video file. */
  file: string;
  caption?: string;
  /** The account this post belongs on, as the profile must be signed in as it. */
  account?: string;
  /** Post nothing when one of the newest posts already has this caption: safe to retry. */
  once?: boolean;
}

const HOME = "https://www.instagram.com/";
const SETTLE_MS = 2_000;
/** Instagram renders each composer dialog after a beat; the next one is awaited, not assumed. */
const DIALOG_MS = 20_000;
/** A rail entry or its menu: this long to show. */
const MENU_MS = 3_000;
/** `once` reads this many of the newest posts. */
const NEWEST = 3;
/** Signed out: this many reloads, this far apart (90 s), before a person is asked. */
const SIGNED_OUT_TRIES = 6;
const SIGNED_OUT_WAIT_MS = 15_000;

const dialog = (name: string): Hints => ({ css: `div[role=dialog][aria-label="${name}"]` });
const next: Hints = { role: "button", name: "/^next$/i" };
const caption: Hints = { role: "textbox", name: "/add a caption/i" };
/** The rail's "Post" (2026-12-23: a "Create new" group; earlier: an entry in the New post menu). */
const postEntry: Hints = { css: 'a:has(svg[aria-label="Post"])' };
const newPost: Hints = { role: "link", name: "/^new post/i" };
const loginForm: Hints = { css: 'input[name="username"]' };
/** The page has drawn: the login form, or the rail's create entry. */
const drawn: Hints = {
  css: `${loginForm.css}, a:has(svg[aria-label="Post"]), a:has(svg[aria-label="New post"])`,
};
/** Read live, not from `fp.html()`: that is cut before Instagram's body starts (2026-12-23). */
const TILES = 'main a[href*="/p/"], main a[href*="/reel/"]';
const RAIL_PROFILE = 'a:has(img[alt$="profile picture"]):not(main a)';

export const instagramCreatePost = defineFlow<CreatePostInput, { url: string | null }>({
  site: "instagram",
  name: "create-post",
  strategies: ["ui"],
  async run(fp, input) {
    await fp.open(HOME);
    // Signed out (the login page, seen ~80 s on 2026-12-05 then signed in again): wait, reload;
    // never on to the rail, where a repair picked "Create new account".
    // The login form is the sign; a missing handle is not (the rail's markup moves).
    let out = await signedOut(fp);
    for (let i = 0; out && i < SIGNED_OUT_TRIES; i++) {
      await fp.wait(SIGNED_OUT_WAIT_MS);
      await fp.open(HOME);
      out = await signedOut(fp);
    }
    if (out) return fp.human("the profile shows Instagram's login page: sign it in");
    const who = (await signedInAs(fp)) ?? "";
    const handle = handleOf(input.account);
    if (handle) {
      if (who && who.toLowerCase() !== handle.toLowerCase())
        return fp.human(
          `this profile posts as @${who}, not @${handle}: sign it in as that account`,
        );
    }
    const me = handle ?? who;
    if (input.once && !me)
      return fp.human("the page does not name the account: cannot check for the post");
    // The profile's posts before the share: the new one is what was not there.
    let before: string[] = [];
    if (me) {
      await fp.open(`${HOME}${me}/`);
      await fp.has({ css: 'main a[href*="/p/"]' }, DIALOG_MS);
      before = await postLinks(fp);
      if (input.once && input.caption) {
        if (!before.length && !/\b0\s+posts\b/i.test(await fp.text()))
          return fp.human("cannot read the profile's posts, so cannot check for this one");
        for (const url of before.slice(0, NEWEST)) {
          await fp.open(url);
          if (!(await fp.has({ css: "main time" }, DIALOG_MS)))
            return fp.human(`cannot read ${url}, so cannot check for this post`);
          if (plain(await fp.text()).includes(plain(input.caption))) return { url };
        }
      }
      await fp.open(HOME);
    }
    if (!(await openComposer(fp))) return fp.human("the composer did not open");
    await fp.act(
      { kind: "upload", files: [input.file] },
      { css: "div[role=dialog] input[type=file]" },
      { goal: "choose the media file" },
    );
    // Crop, then Edit: the defaults are what we want, so each is one Next.
    for (const step of ["Crop", "Edit"] as const) {
      if (!(await fp.has(dialog(step), DIALOG_MS)))
        return fp.human(`the composer did not reach ${step} (on ${fp.url()})`);
      await fp.act({ kind: "click" }, next, { goal: `past ${step.toLowerCase()}` });
    }
    if (!(await fp.has(caption, DIALOG_MS))) return fp.human("no caption box in the composer");
    if (input.caption)
      await fp.act({ kind: "fill", value: input.caption }, caption, { goal: "type the caption" });
    const share = { role: "button", name: "/^share$/i" } as const;
    if (!(await fp.has(share, 5_000))) return fp.human("no Share button in the composer");
    await fp.act({ kind: "click" }, share, { goal: "publish the post", irreversible: true });
    // Instagram uploads, then says so; the profile gains the post a moment later.
    for (let i = 0; i < 15; i++) {
      await fp.wait(SETTLE_MS);
      const text = await fp.text();
      if (/something went wrong|couldn.t share|try again/i.test(text))
        return fp.human(`Instagram did not take the post: ${text.slice(0, 200)}`);
      if (!/your post has been shared|post shared/i.test(text)) continue;
      for (let j = 0; j < 10; j++) {
        await fp.open(`${HOME}${me}/`);
        const fresh = (await postLinks(fp)).filter((u) => !before.includes(u));
        if (fresh[0]) return { url: fresh[0] };
        await fp.wait(SETTLE_MS);
      }
      return { url: null };
    }
    return fp.human(`the composer never confirmed the post (on ${fp.url()})`);
  },
});

/**
 * Instagram has two rails: "Post" opens the composer, or "New post" opens it (or a menu with "Post").
 * Each is looked for before it is used, and never repaired: a guess once picked "Create new account".
 */
async function openComposer(fp: Pick<FlowPage, "has" | "act">): Promise<boolean> {
  const composer = dialog("Create new post");
  // Enter, never a click: the pointer on the wide rail expands it over the link (2026-12-08, -23).
  const enter = (entry: Hints, goal: string) =>
    fp.act({ kind: "press", key: "Enter" }, entry, { goal, repair: false });
  // Three tries: a link does nothing until the page's script is ready, and a menu takes two.
  for (let i = 0; i < 3; i++) {
    if (await fp.has(postEntry, MENU_MS)) {
      await enter(postEntry, "choose a post");
      if (await fp.has(composer, DIALOG_MS)) return true;
    } else if (await fp.has(newPost, MENU_MS)) {
      await enter(newPost, "open the create menu");
      if (await fp.has(composer, MENU_MS)) return true;
    }
  }
  return false;
}

/** Text as compared: one space between words, emoji without their style mark. */
const plain = (s: string) =>
  s
    .normalize("NFC")
    .replace(/\uFE0F/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** `@name`/`name`: a handle. `instagram@lana2`: plan.account's profile pick (`runnerForAccount`), no handle; the rail says it. */
export function handleOf(account: string | undefined): string | undefined {
  const a = account?.replace(/^@/, "");
  return a && !a.includes("@") ? a : undefined;
}

/** The handle the rail shows for the signed-in account, or null when the page does not say. */
async function signedInAs(fp: Pick<FlowPage, "page">): Promise<string | null> {
  for (const href of await pageCall(fp.page, "doc.hrefs", RAIL_PROFILE)) {
    const m = /^\/([A-Za-z0-9._]+)\/$/.exec(href);
    if (m?.[1]) return m[1];
  }
  return null;
}

/** Instagram's login page: its form, or its heading. */
async function signedOut(fp: Pick<FlowPage, "has" | "text">): Promise<boolean> {
  await fp.has(drawn, DIALOG_MS);
  return (await fp.has(loginForm)) || /Log into Instagram/.test(await fp.text());
}

/** Links to the posts in the profile's grid, newest first as Instagram lists them (pinned before). */
async function postLinks(fp: Pick<FlowPage, "page">): Promise<string[]> {
  const out = new Set<string>();
  for (const href of await pageCall(fp.page, "doc.hrefs", TILES)) {
    // `/p/X/`, or `/<handle>/p/X/` (2026-12)
    const m = /(\/(?:p|reel)\/[^"?/]+)/.exec(href);
    if (m) out.add(`https://www.instagram.com${m[1]}/`);
  }
  return [...out];
}
