import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { SignInContext } from "../src/auth/login.js";
import { secondStep, signInState } from "../src/auth/sign-in-kit.js";
import { defineFlow, flowRunner } from "../src/browser/flow.js";
import type { SecondWay } from "../src/walks/spec.js";

// Google's list (WA-1512): a choice that never holds still timed out a 15 s click
const WIGGLE =
  "<style>@keyframes w{from{transform:translateX(0)}to{transform:translateX(40px)}}.w{display:inline-block;animation:w .2s infinite alternate}</style>";
const PAGES: Record<string, string> = {
  // moves until 6 s, then holds still
  "/settles": `<title>t</title>${WIGGLE}<a class=w id=c href="#" onclick="document.title='totp';return false">Get a code from the authenticator app</a><script>setTimeout(()=>{c.style.animation='none'},6000)</script>`,
  // never holds still
  "/never": `<title>t</title>${WIGGLE}<a class=w href="#" onclick="document.title='totp';return false">Get a code from the authenticator app</a>`,
  // moves, and at 2 s the view is swapped for one with no choice
  "/swapped": `<title>t</title>${WIGGLE}<div id=v><a class=w href="#" onclick="document.title='totp';return false">Get a code from the authenticator app</a></div><script>setTimeout(()=>{v.innerHTML='<h1>Check your phone</h1>'},2000)</script>`,
};

const WAYS: SecondWay[] = [
  {
    way: "totp",
    choice: { css: ':is(a,button):has-text("authenticator app")' },
  } as SecondWay,
];

describe("secondStep: a choice that will not hold still (WA-1512)", () => {
  const server = createServer((q, r) =>
    r.writeHead(200, { "content-type": "text/html" }).end(PAGES[q.url ?? ""] ?? ""),
  );
  const ready = new Promise<string>((ok) =>
    server.listen(0, "127.0.0.1", () =>
      ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
  afterAll(() => server.close());

  const runOn = async (path: string) => {
    const base = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-second-"));
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
      { pace: null },
    );
    const st = signInState("google");
    const flow = defineFlow<undefined, { title: string; ms: number }>({
      site: "scratch",
      name: "second",
      async run(fp) {
        await fp.open(`${base}${path}`);
        const ctx = {
          fp,
          cred: { username: "wren", recoveryCodes: [], passkeys: [] },
          offers: (k: string) => k === "totp",
          inbox: () => null,
          code: async () => "123456",
        } as unknown as SignInContext;
        const t = Date.now();
        await secondStep(st, ctx, WAYS);
        return { title: await fp.page.title(), ms: Date.now() - t };
      },
    });
    return { ...(await runner.run(flow, undefined)), st };
  };

  it("a choice that settles late: one short miss, a second look, the click", async () => {
    const { title, ms, st } = await runOn("/settles");
    expect(title).toBe("totp");
    expect(st.submitted).toBe(true);
    // one 4 s miss, then the click: never the 15 s act timeout
    expect(ms).toBeGreaterThanOrEqual(4_000);
    expect(ms).toBeLessThan(14_000);
  }, 40_000);

  it("a view swapped under the click: back to the walk, nothing clicked, nothing failed", async () => {
    const { title, st } = await runOn("/swapped");
    expect(title).toBe("t");
    expect(st.submitted).toBe(false);
    // the way back to the list is not a loop, once a try
    expect(st.listed).toBe(0);
    expect(st.slipped).toBe(true);
  }, 40_000);

  it("a choice that never holds still: three short misses, then the timeout fails the try", async () => {
    await expect(runOn("/never")).rejects.toThrow(/Timeout 4000ms|authenticator/);
  }, 40_000);
});
