import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { watchDialogs } from "../src/browser/dialogs.js";
import { defineFlow, flowRunner } from "../src/browser/flow.js";
import type { LiveView, SignInBy } from "../src/browser/live-view.js";
import { SessionPark } from "../src/browser/park.js";
import type { Session } from "../src/browser/session.js";

// The live view's account button (designs/2026-11-25-live-view.md §Logins by account): the run
// that holds the session signs in on the clicked tab, then goes back to its own page.
describe("the account button's sign-in runs in the run that owns the session", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser.close();
  });

  it("signs in on the clicked tab through the runner's login, one at a time, and lets go at the end", async () => {
    const context = await browser.newContext();
    const main = await context.newPage();
    const popup = await context.newPage();
    const set: (SignInBy | null)[] = [];
    const live = {
      signInBy: (fn: SignInBy | null) => void set.push(fn),
      flow: () => undefined,
      person: () => undefined,
    } as unknown as LiveView;
    const session = {
      context,
      page: main,
      passkeys: {},
      dialogs: watchDialogs(context),
      live,
      close: () => context.close(),
    } as unknown as Session;
    const park = new SessionPark({ idleMs: 60_000, max: 1 });
    await park.put("scratch", session);
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-sign-in-by-"));
    let finish = () => {};
    const logging = new Promise<void>((r) => {
      finish = r;
    });
    const calls: [Page, string, string | undefined][] = [];
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
      {
        pace: null,
        park,
        resume: false,
        login: async (fp, site, account) => {
          calls.push([fp.page, site, account]);
          await logging;
          return "signed-in";
        },
      },
    );
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const flow = defineFlow<undefined, boolean>({
      site: "scratch",
      name: "hold",
      async run(fp) {
        await held;
        return fp.page === main;
      },
    });
    const ran = runner.run(flow, undefined);
    await expect.poll(() => set.length).toBe(1);
    const signIn = set[0] as SignInBy;
    const first = signIn(popup, "google", "google@ops");
    // a second click while one runs: busy, no second driver
    expect(await signIn(popup, "google", "google")).toBe("busy");
    finish();
    expect(await first).toBe("signed-in");
    expect(calls).toEqual([[popup, "google", "google@ops"]]);
    release();
    // the run is back on its own page
    expect(await ran).toBe(true);
    expect(set.at(-1)).toBeNull();
    await park.closeAll();
  }, 60_000);
});
