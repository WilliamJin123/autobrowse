/**
 * The browser half of `aws login --remote`: the CLI prints an authorize
 * URL and waits for a verification code that the signed-in console shows.
 * Mapped 2026-09-22 in explore: the authorize URL lands on "Continue with
 * an active session" with one card per console session (no button role:
 * the card's click handler sits on an ancestor div; since 2026-09-23 a card
 * shows only the user name, no account id); the confirmation page
 * renders the code in a Cloudscape code view whose text is elided, so the
 * "Copy verification code" button is the honest source, read through a
 * clipboard shim. The code never leaves the process: the chore pipes it
 * into the CLI's stdin.
 *
 * A stale sign-in cookie makes AWS answer "400 Bad Request … clear your
 * cookies" (2026-09-25, twice). Then the AWS cookies (this profile only) are
 * cleared, the console signs in fresh, and the card is tried once more.
 * A lapsed console session (2026-09-29) is renewed first: the console opens
 * before the authorize URL, so its login wall signs in with stored credentials.
 */
import { defineFlow, type FlowPage } from "../flow.js";
import { pageCall } from "../page-world.js";

export interface AwsCliLoginInput {
  /** The URL `aws login --remote` printed. */
  url: string;
  /** The IAM user (or root email) whose session card to pick; the first card when absent. */
  user?: string;
}

// The in-page functions below run in the browser; this module compiles without the DOM lib.
const CARD_MS = 60_000;
const CODE_MS = 60_000;
const COPY = { role: "button", name: "Copy verification code" } as const;
const BAD_REQUEST = { role: "heading", name: "Bad Request" } as const;
const AWS_COOKIES = /(^|\.)aws\.amazon\.com$/;

export const awsCliLogin = defineFlow<AwsCliLoginInput, { code: string }>({
  site: "aws",
  name: "cli-login",
  async run(fp, { url, user }) {
    if ((await continueSession(fp, url, user)) === "stale") {
      await fp.page.context().clearCookies({ domain: AWS_COOKIES });
      if ((await continueSession(fp, url, user)) === "stale")
        return fp.human(`AWS still says Bad Request at ${fp.url()} after fresh cookies`);
    }
    // The page's own click handler calls the clipboard: the shim must sit in its world.
    const code = await pageCall(fp.page, "aws.copyCode");
    if (!code) return fp.human("the Copy button gave nothing");
    return { code };
  },
});

/** Pick the session card on the authorize page; "code" when the code page shows, "stale" on AWS's 400. */
async function continueSession(
  fp: FlowPage,
  url: string,
  user: string | undefined,
): Promise<"code" | "stale"> {
  // A lapsed console session still shows its card, and the card then leads to a sign-in page, not the code
  // (2026-09-29): open the console first so the runner signs in on its wall. The authorize URL is on the
  // sign-in host: land on it on purpose.
  await fp.open("https://console.aws.amazon.com/");
  await fp.open(url, { allowWall: true });
  if (await fp.has(BAD_REQUEST, 2_000)) return "stale";
  const card = { text: user ?? "/./" } as const;
  if (!(await fp.has({ text: "Continue with an active session" }, CARD_MS))) {
    await fp.open("https://console.aws.amazon.com/");
    await fp.open(url, { allowWall: true });
    if (!(await fp.has({ text: "Continue with an active session" }, CARD_MS)))
      return fp.human(`no active console session offered at ${fp.url()}`);
  }
  if (user && !(await fp.has(card, 5_000)))
    return fp.human(`no session card for ${user} on ${fp.url()}`);
  await pageCall(fp.page, "aws.pickSession", user ?? null);
  // The code page, or AWS's 400 for a stale cookie: whichever shows first.
  const at = Date.now();
  while (Date.now() - at < CODE_MS) {
    if (await fp.has(COPY, 1_000)) return "code";
    if (await fp.has(BAD_REQUEST)) return "stale";
  }
  return fp.human(`no verification code shown at ${fp.url()}`);
}
