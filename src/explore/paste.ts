import type { Locator, Page } from "playwright";
import { pageCall } from "../browser/page-world.js";

/**
 * Paste: routine long text in one act (a mail body, a doc), as a person's Cmd+V.
 * Never the OS clipboard: a paste event with the text, then one insert if the page did not take it.
 * Anti-bot checks flag pasted text, so the guard refuses where they watch.
 */

/** Test and proctored-check hosts: they log paste events. */
export const TEST_HOSTS =
  /(^|\.)(hackerrank|codesignal|coderpad|codility|coderbyte|hackerearth|leetcode|hirevue|shl|ondemandassessment|criteriacorp|testgorilla|karat|mettl|imocha|harver|pymetrics|talentlens|cappfinity)\./i;

export interface PasteCheck {
  url: string;
  /** The session runs a preset (`--preset proctored`). */
  preset: boolean;
  /** A wall on the page now. */
  wall: { kind: string } | null;
  /** A captcha in view now, or one solved on this page. */
  captcha: boolean;
}

/** Why paste may not run here, or null. */
export function pasteRefusal(o: PasteCheck): string | null {
  const host = URL.canParse(o.url) ? new URL(o.url).hostname : "";
  if (o.preset || TEST_HOSTS.test(host))
    return "paste refused: this is a test page. Tests log pasted text; use `type`";
  if (o.wall?.kind === "login" || o.wall?.kind === "challenge")
    return "paste refused: a sign-in or check page. Use `place` for a secret, `type` or `fill` for the rest";
  if (o.captcha)
    return "paste refused: this page has a captcha, so it watches for bots. Use `type`";
  return null;
}

export type Pasted = "editor" | "insert";

/**
 * Paste `text` into what has focus in `scope`'s document.
 * "editor": the page's own paste handler took it. "insert": the text went in as one input.
 */
export async function pasteInto(page: Page, scope: Locator, text: string): Promise<Pasted> {
  const got = await pageCall(scope, "explore.paste", text);
  if (got === "none") throw new Error("paste: nothing has focus. Pass `hints` for the box");
  if (got === "secret") throw new Error("paste refused: a password or code box. Use `place`");
  // a cross-origin frame or a box execCommand skips: one trusted insert into the focus
  if (got === "frame") {
    await page.keyboard.insertText(text);
    return "insert";
  }
  return got;
}
