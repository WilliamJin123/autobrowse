/**
 * A post from a local file, which the API cannot do: publishing through
 * graph.instagram.com wants the media at a public URL, and a file on this
 * machine has none. Mapped 2026-09-22 in headless explore on
 * instagram.com: the "New post" rail item opens a small menu whose "Post"
 * entry opens the composer, and the composer is four dialogs —
 * "Create new post" (a file input behind "Select from computer"), "Crop"
 * (Next), "Edit" (the filters, Next), then "Create new post" again with
 * the caption box and Share. Share is the irreversible act; the route
 * says so, and a run that is not approved stops before it.
 */
import { defineFlow } from "../flow.js";
import type { Hints } from "../locate.js";
import { linksOn } from "./kit.js";

export interface CreatePostInput {
  /** A local image or video file. */
  file: string;
  caption?: string;
  /** The account this post belongs on, as the profile must be signed in as it. */
  account?: string;
}

const HOME = "https://www.instagram.com/";
const SETTLE_MS = 2_000;
/** Instagram renders each composer dialog after a beat; the next one is awaited, not assumed. */
const DIALOG_MS = 20_000;
/** The composer straight from the rail, else the menu: this long to tell. */
const MENU_MS = 3_000;
/** Signed out: this many reloads, this far apart (90 s), before a person is asked. */
const SIGNED_OUT_TRIES = 6;
const SIGNED_OUT_WAIT_MS = 15_000;

const dialog = (name: string): Hints => ({ css: `div[role=dialog][aria-label="${name}"]` });
const next: Hints = { role: "button", name: "/^next$/i" };
const caption: Hints = { role: "textbox", name: "/add a caption/i" };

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
    const before = await postLinks(fp, handle ?? who);
    // The rail item opens the composer (2026-12), or on some accounts a menu
    // (Post / Live video / Ad) whose Post entry carries the icon.
    // Enter, not a click: the pointer on the wide rail expands it, and the panel covers the link (2026-12-08)
    await fp.act(
      { kind: "press", key: "Enter" },
      { role: "link", name: "/^new post/i" },
      { goal: "open the create menu" },
    );
    if (!(await fp.has(dialog("Create new post"), MENU_MS)))
      await fp.act(
        { kind: "click" },
        { css: 'a:has(svg[aria-label="Post"])' },
        { goal: "choose a post" },
      );
    if (!(await fp.has(dialog("Create new post"), DIALOG_MS)))
      return fp.human("the composer did not open");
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
      const me = handle ?? who;
      for (let j = 0; j < 10; j++) {
        await fp.open(`${HOME}${me}/`);
        const fresh = (await postLinks(fp, me)).filter((u) => !before.includes(u));
        if (fresh[0]) return { url: fresh[0] };
        await fp.wait(SETTLE_MS);
      }
      return { url: null };
    }
    return fp.human(`the composer never confirmed the post (on ${fp.url()})`);
  },
});

/** `@name`/`name`: a handle. `instagram@lana2`: plan.account's profile pick (`runnerForAccount`), no handle; the rail says it. */
export function handleOf(account: string | undefined): string | undefined {
  const a = account?.replace(/^@/, "");
  return a && !a.includes("@") ? a : undefined;
}

/** The handle the rail shows for the signed-in account, or null when the page does not say. */
async function signedInAs(fp: { html(): Promise<string> }): Promise<string | null> {
  const html = await fp.html();
  // img nested in the link (2026-12: divs between); the alt names the same handle
  return (
    /href="\/([A-Za-z0-9._]+)\/"[\s\S]{0,3000}?alt="\1's profile picture"/.exec(html)?.[1] ?? null
  );
}

/** Instagram's login page: its form, or its heading. */
async function signedOut(fp: { html(): Promise<string> }): Promise<boolean> {
  const html = await fp.html();
  return /name="username"|Log into Instagram/.test(html);
}

/** Links to this account's posts on the page, newest first as Instagram lists them. `/p/X/`, or `/<handle>/p/X/` (2026-12). */
const postLinks = (fp: { html(): Promise<string> }, _who: string) =>
  linksOn(
    fp,
    /href="(?:\/[A-Za-z0-9._]+)?(\/(?:p|reel)\/[^"?/]+)\/?"/g,
    (p) => `https://www.instagram.com${p}/`,
  );
