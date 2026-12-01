import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { personStep } from "../src/auth/login.js";
import { missingNeeds } from "../src/browser/film.js";
import { defineFlow, flowRunner, personRerun } from "../src/browser/flow.js";
import { type BrowserOptions, NeedsHuman } from "../src/browser/session.js";

describe("a person's step in a flow", () => {
  let loads = 0;
  // the "person": from the second load on, the check passes by itself after a moment
  const server = createServer((q, r) => {
    r.writeHead(200, { "content-type": "text/html" });
    if (q.url !== "/check") return r.end("<title>in</title><h1>Signed in</h1>");
    const answered = ++loads > 1;
    r.end(
      `<title>check</title><h1>Verify it's you</h1>${answered ? "<script>setTimeout(() => (location = '/in'), 1500)</script>" : ""}`,
    );
  });
  const ready = new Promise<string>((ok) =>
    server.listen(0, "127.0.0.1", () =>
      ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
  afterAll(() => server.close());
  const dir = mkdtempSync(join(tmpdir(), "autobrowse-person-"));
  const opts: BrowserOptions = {
    tier: "local",
    engine: "chromium",
    profilesDir: join(dir, "profiles"),
    artifactsDir: join(dir, "artifacts"),
    headless: true,
  };
  const told: string[] = [];
  const check = (base: string) =>
    defineFlow<undefined, string>({
      site: "scratch",
      name: "check",
      async run(fp) {
        await fp.open(`${base}/check`);
        await personStep(
          {
            fp,
            cred: { username: "a@example.com" } as never,
            notify: async (t) => void told.push(t),
          },
          "a phone tap",
        );
        return fp.url();
      },
    });

  it("headless: runs once more in the window's browser, tells the person once, goes on when the page moves", async () => {
    const base = await ready;
    const windows: BrowserOptions[] = [];
    const runner = flowRunner(opts, {
      pace: null,
      runs: null,
      resume: false,
      // no window in a test: the same headless browser stands in for it
      person: (o) => {
        windows.push(o);
        return o;
      },
    });
    expect(await runner.run(check(base), undefined)).toBe(`${base}/in`);
    expect(loads).toBe(2);
    expect(windows).toHaveLength(1);
    expect(told).toEqual([
      "Sign-in for a@example.com waits for you in a browser window: a phone tap",
    ]);
  }, 60_000);

  it("the default rerun: headed on a local screen, a film left with the first try", () => {
    const film = { dir: "/tmp/take", size: { width: 1280, height: 800 } };
    const rerun = personRerun({ tier: "local", film }, true);
    expect(rerun?.({ ...opts, film })).toEqual({ ...opts, headless: false, film: null });
    expect(personRerun({ tier: "local" }, false)).toBeNull();
    expect(personRerun({ tier: "browserbase", film }, true)).toBeNull();
  });

  it.skipIf(!!missingNeeds(["ffmpeg"]).length)(
    "a filmed run: the person's rerun runs without the film, the first try keeps it",
    async () => {
      const base = await ready;
      loads = 0;
      told.length = 0;
      const take = join(dir, "take");
      const film = { dir: take, size: { width: 800, height: 600 } };
      const reruns: BrowserOptions[] = [];
      const runner = flowRunner(
        { ...opts, film },
        {
          pace: null,
          runs: null,
          resume: false,
          // the default rerun, still headless: no window in a test
          person: (o) => {
            const r = {
              ...(personRerun({ tier: "local" }, true)?.(o) as BrowserOptions),
              headless: true,
            };
            reruns.push(r);
            return r;
          },
        },
      );
      expect(await runner.run(check(base), undefined)).toBe(`${base}/in`);
      expect(reruns.map((r) => r.film)).toEqual([null]);
      // the first try's film finished: its mp4, its pane no longer filming
      expect(readdirSync(take)).toContain("web-1.mp4");
      expect(JSON.parse(readFileSync(join(take, "web-1.json"), "utf8")).filming).toBeUndefined();
    },
    90_000,
  );

  it("with no window to open, it is a NeedsHuman marked as a person's", async () => {
    const base = await ready;
    const runner = flowRunner(opts, { pace: null, runs: null, resume: false, person: false });
    const err = await runner.run(check(base), undefined).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NeedsHuman);
    expect((err as NeedsHuman).person).toBe(true);
    expect((err as NeedsHuman).message).toBe("scratch: a phone tap");
  }, 60_000);
});
