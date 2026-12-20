/**
 * The render and exit rungs of the fetch ladder (`reach/ladder.ts`): one page
 * in a stealth browser. Profile `fetch` leaves on the machine's own line;
 * `fetch@exit` leaves by the exit `EGRESS_SITES=fetch@exit:<name>` maps to it
 * (none mapped: `NoExit`, and the ladder stops with block `no-exit`).
 * The browser opens through `openSession`, like every autobrowse browser, and
 * stays warm in the `SessionPark` under its profile key. One render at a time
 * per profile. Nothing is blocked from loading: the page must look like a person's.
 * A challenge page gets up to 15 s to clear itself. A wall still there (a challenge, or a page
 * with almost no text) goes to the flows' captcha solver (`browser/captcha`), with the same hands
 * and eyes, up to `attempts` tries; then the page is read again. What is left is a block.
 */
import type { Page, Response as PwResponse } from "playwright";
import { htmlText } from "../reach/html.js";
import { challengeOf, NoExit } from "../reach/ladder.js";
import { checkUrl, landedOk } from "../reach/net-guard.js";
import { type CaptchaOutcome, type Eyes, findCaptcha, solveCaptcha } from "./captcha/index.js";
import type { Hands } from "./human/index.js";
import { backgroundPage } from "./own-tabs.js";
import type { SessionPark } from "./park.js";
import { ProfilePool } from "./profile-pool.js";
import { type BrowserOptions, openSession } from "./session.js";

export type RenderProfile = "fetch" | "fetch@exit";

export interface RenderedPage {
  finalUrl: string;
  /** The last document response's status (after a challenge cleared, the page's). */
  status: number | null;
  type: string | null;
  html: string;
  /** What `probe` read off the page, when one was asked. */
  probed?: unknown;
}

export interface RenderAsk {
  profile: RenderProfile;
  /** The colour scheme the page is told the person prefers; the browser's own when absent. */
  scheme?: "light" | "dark";
  /** Reads the live page after the wall wait, before it closes (`web GET /brand`). */
  probe?: (page: Page) => Promise<unknown>;
}

/** What `ApiLeg.render` is. Throws `NoExit` for `fetch@exit` with no exit mapped. */
export type Render = (url: string, o: RenderAsk) => Promise<RenderedPage>;

const NAV_MS = 45_000;
const CLEAR_POLLS = 15;
const CLEAR_EVERY_MS = 1_000;

/** Reads the page until no challenge marker shows, or the polls run out; returns the last read. */
export async function clearChallenge(
  read: () => Promise<RenderedPage>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<RenderedPage> {
  let page = await read();
  for (let i = 0; i < CLEAR_POLLS && challengeOf(page); i++) {
    await sleep(CLEAR_EVERY_MS);
    page = await read();
  }
  return page;
}

/** Below this many characters of text a page may be a wall with no marker the ladder names. */
const WALL_TEXT = 1500;

/** A page the captcha solver should look at: a named challenge, or next to no text. */
export const looksWalled = (page: RenderedPage): boolean =>
  !!challengeOf(page) || htmlText(page.html).text.length < WALL_TEXT;

export interface RenderCaptcha {
  hands: Hands;
  /** Absent or null: checkboxes only. */
  eyes: Eyes | readonly Eyes[] | null;
  /** Solver tries per render; 0 turns it off. */
  attempts: number;
}

/**
 * Solves the captcha a walled page shows, then reads it again (a solved wall reloads, so the
 * challenge wait runs once more). Stops at the first try that solves it, finds none, or cannot.
 */
export async function solveWall(
  page: RenderedPage,
  read: () => Promise<RenderedPage>,
  solve: () => Promise<CaptchaOutcome>,
  attempts: number,
  sleep?: (ms: number) => Promise<void>,
): Promise<RenderedPage> {
  if (!looksWalled(page)) return page;
  for (let n = 0; n < attempts; n++) {
    const got = await solve();
    if (got.solved) return clearChallenge(read, sleep);
    // No captcha, one the solver can't do, a person's, a banned IP, DataDome (each miss counts
    // against the IP): another try says the same.
    if (!got.kind || /needs eyes/.test(got.reason) || got.code === "person") break;
    if (got.code === "banned" || got.vendor === "datadome") break;
  }
  return page;
}

export interface RenderDeps {
  opts: BrowserOptions;
  /** The flows' captcha solver; absent, a wall that outlives the wait is a block. */
  captcha?: RenderCaptcha;
  /** Without a park the browser closes after each render. */
  park?: SessionPark;
  /** The profile's one browser, shared with the flows (U15); a render is a read. */
  pool?: ProfilePool;
  sleep?: (ms: number) => Promise<void>;
}

export function renderer(deps: RenderDeps): Render {
  const { opts, park } = deps;
  const pool = deps.pool ?? new ProfilePool({ park });
  return async (url, { profile, scheme, probe }) => {
    if (profile === "fetch@exit" && !opts.egress?.exitFor(profile)) throw new NoExit();
    // The same key flows use for a park slot (`browser/flow.ts`).
    const key = (await opts.profileName?.(profile)) ?? profile;
    return pool.use(
      key,
      "read",
      () => openSession(profile, opts),
      async (lease, leave) => {
        const { session } = lease;
        // a fetch is a read no person takes over; a joined read leaves the window alone
        if (lease.owner) await session.offscreen?.(true);
        let healthy = false;
        try {
          // A joined read already has its own tab; the owner keeps the main page as it was.
          const page = lease.owner
            ? await backgroundPage(session.context, session.page)
            : lease.page;
          try {
            let last: PwResponse | null = null;
            page.on("response", (r) => {
              if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) last = r;
            });
            if (scheme) await page.emulateMedia({ colorScheme: scheme });
            await checkUrl(url, { browser: true });
            await page.goto(url, { waitUntil: "load", timeout: NAV_MS });
            await landedOk(page);
            const read = async (): Promise<RenderedPage> => ({
              finalUrl: page.url(),
              status: last?.status() ?? null,
              type: last?.headers()["content-type"] ?? null,
              // A challenge reloads the page under us: wait it out once, then read again.
              html: await page.content().catch(async () => {
                await page.waitForLoadState("domcontentloaded").catch(() => undefined);
                return page.content();
              }),
            });
            let got = await clearChallenge(read, deps.sleep);
            const c = deps.captcha;
            if (c?.attempts && looksWalled(got) && (await findCaptcha(page).catch(() => null)))
              got = await solveWall(
                got,
                read,
                () => solveCaptcha(page, { hands: c.hands, eyes: c.eyes }),
                c.attempts,
                deps.sleep,
              );
            healthy = true;
            return probe ? { ...got, probed: await probe(page) } : got;
          } finally {
            await page.close().catch(() => undefined);
          }
        } finally {
          leave({ discard: !healthy });
        }
      },
    );
  };
}
