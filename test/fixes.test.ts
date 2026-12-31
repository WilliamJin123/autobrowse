import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fileFixes, memoryFixes } from "../src/browser/fixes.js";
import { defineFlow, flowRunner } from "../src/browser/flow.js";
import type { Hints } from "../src/browser/locate.js";
import type { Repairer } from "../src/browser/repair.js";

describe("fixes", () => {
  it("keeps a working repair by flow, goal and broken hints; drops and forgets", () => {
    const fixes = memoryFixes();
    const report = {
      site: "x@wren",
      flow: "x@wren/login",
      goal: "click Next",
      failed: { role: "button", name: "Next" },
      hints: { role: "button", name: "Continue" },
      reason: "renamed",
      url: "https://x.com/i/flow/login",
    };
    fixes.learn({ ...report, ok: false });
    expect(fixes.list()).toEqual([]);
    fixes.learn({ ...report, ok: true });
    // Kept under the base site: every account's run shares it.
    expect(fixes.find("x/login", "click Next", report.failed)).toEqual({
      hints: report.hints,
      detours: [],
    });
    fixes.used("x/login", "click Next", report.failed);
    expect(fixes.list()[0]?.used).toBe(1);
    fixes.drop("x/login", "click Next", report.failed);
    expect(fixes.find("x/login", "click Next", report.failed)).toBeNull();
    fixes.learn({ ...report, ok: true });
    expect(fixes.forget("x/login")).toBe(1);
    expect(fixes.list()).toEqual([]);
  });

  const server = createServer((q, r) =>
    r.writeHead(200, { "content-type": "text/html" }).end(
      q.url === "/detour"
        ? "<title>t</title><button id=s onclick=\"document.title='sent'\">Send</button><button onclick=\"document.title+=' next'\">Next</button>"
        : q.url === "/send"
          ? "<title>t</title><button id=s onclick=\"document.title='sent'\">Send</button>"
          : q.url === "/screen"
            ? // A new screen in the way: "Pay now" shows only after "Continue".
              "<title>t</title><button onclick=\"this.remove();document.getElementById('p').hidden=false\">Continue</button><button id=p hidden onclick=\"document.title='paid'\">Pay now</button>"
            : "<title>t</title><button onclick=\"document.title='paid'\">Pay now</button>",
    ),
  );
  const ready = new Promise<string>((ok) =>
    server.listen(0, "127.0.0.1", () =>
      ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`),
    ),
  );
  afterAll(() => server.close());

  it("the next run goes straight to the kept fix: no model, no wait on the stale hints", async () => {
    const url = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-fixes-"));
    const fixes = fileFixes(join(dir, "fixes.json"));
    let asked = 0;
    const repairer: Repairer = {
      id: "count",
      async propose() {
        asked += 1;
        return { hints: { role: "button", name: "Pay now" }, reason: "renamed" };
      },
    };
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
      { pace: null, repairer, fixes },
    );
    let actMs = 0;
    const pay = defineFlow<undefined, string>({
      site: "scratch",
      name: "pay",
      async run(fp) {
        await fp.open(url);
        const t = Date.now();
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Checkout" },
          { goal: "pay", timeoutMs: 3_000 },
        );
        actMs = Date.now() - t;
        return fp.page.title();
      },
    });
    expect(await runner.run(pay, undefined)).toBe("paid");
    expect(asked).toBe(1);
    expect(actMs).toBeGreaterThanOrEqual(3_000);
    expect(await runner.run(pay, undefined)).toBe("paid");
    expect(asked).toBe(1);
    expect(actMs).toBeLessThan(3_000);
    // A fresh read of the file: the fix outlives the process.
    expect(fileFixes(join(dir, "fixes.json")).list()[0]).toMatchObject({
      flow: "scratch/pay",
      goal: "pay",
      used: 1,
    });
  }, 60_000);

  it("a repair whose run then fails is not kept; a kept fix in a failed run is dropped", async () => {
    const url = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-provisional-"));
    const fixes = fileFixes(join(dir, "fixes.json"));
    const repairer: Repairer = {
      id: "wrong",
      async propose() {
        return { hints: { role: "button", name: "Pay now" }, reason: "renamed" };
      },
    };
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
      { pace: null, repairer, fixes },
    );
    const pay = defineFlow<undefined, string>({
      site: "scratch",
      name: "pay-check",
      async run(fp) {
        await fp.open(url);
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Checkout" },
          { goal: "pay", timeoutMs: 2_000 },
        );
        // the click went to the wrong control: the check after it fails
        return fp.human("the pay did not take");
      },
    });
    await expect(runner.run(pay, undefined)).rejects.toThrow(/did not take/);
    expect(fixes.list()).toEqual([]);
    fixes.learn({
      site: "scratch",
      flow: "scratch/pay-check",
      goal: "pay",
      failed: { role: "button", name: "Checkout" },
      hints: { role: "button", name: "Pay now" },
      reason: "kept before",
      url,
      ok: true,
    });
    await expect(runner.run(pay, undefined)).rejects.toThrow(/did not take/);
    expect(fixes.list()).toEqual([]);
  }, 60_000);

  it("a new screen in the way: one detour click on the live page, then the op; kept for next run", async () => {
    const url = `${await ready}screen`;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-detour-"));
    const fixes = fileFixes(join(dir, "fixes.json"));
    const asked: number[] = [];
    const repairer: Repairer = {
      id: "detour",
      async propose(req) {
        asked.push(req.detours?.length ?? 0);
        return req.detours?.length
          ? { hints: { role: "button", name: "Pay now" }, reason: "behind a screen" }
          : { hints: { role: "button", name: "Continue" }, reason: "new screen", detour: true };
      },
    };
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
      { pace: null, repairer, fixes },
    );
    const pay = defineFlow<undefined, string>({
      site: "scratch",
      name: "pay-screen",
      async run(fp) {
        await fp.open(url);
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Checkout" },
          { goal: "pay", timeoutMs: 2_000 },
        );
        return fp.page.title();
      },
    });
    expect(await runner.run(pay, undefined)).toBe("paid");
    expect(asked).toEqual([0, 1]);
    expect(fixes.list()[0]).toMatchObject({
      detours: [{ role: "button", name: "Continue" }],
      hints: { role: "button", name: "Pay now" },
    });
    expect(await runner.run(pay, undefined)).toBe("paid");
    expect(asked).toEqual([0, 1]);
  }, 60_000);

  it("never takes a detour that commits something", async () => {
    const url = `${await ready}screen`;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-detour-"));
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
        fixes: memoryFixes(),
        repairer: {
          id: "bad",
          propose: async () => ({
            hints: { role: "button", name: "Confirm order" },
            reason: "x",
            detour: true,
          }),
        },
      },
    );
    const pay = defineFlow<undefined, string>({
      site: "scratch",
      name: "pay-bad",
      async run(fp) {
        await fp.open(url);
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Checkout" },
          { goal: "pay", timeoutMs: 1_000 },
        );
        return fp.page.title();
      },
    });
    await expect(runner.run(pay, undefined)).rejects.toThrow();
  }, 60_000);

  it("a detour never presses a control that commits, proposed or kept, by the control's own words", async () => {
    const url = `${await ready}detour`;
    const next = { role: "button", name: "Next" };
    const failed = { role: "button", name: "Onward" };
    const run = async (kept: boolean) => {
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-detour-"));
      const fixes = memoryFixes();
      if (kept)
        fixes.learn({
          site: "scratch",
          flow: "scratch/onward",
          goal: "send it",
          failed,
          hints: next,
          detours: [{ id: "s" }],
          reason: "kept by an older version",
          url,
          ok: true,
        });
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
          fixes,
          repairer: {
            id: "detour",
            propose: async (req) =>
              kept
                ? null
                : req.detours?.length
                  ? { hints: next, reason: "renamed" }
                  : { hints: { id: "s" }, reason: "in the way", detour: true },
          },
        },
      );
      let title = "";
      const step = defineFlow<undefined, void>({
        site: "scratch",
        name: "onward",
        async run(fp) {
          await fp.open(url);
          try {
            // the goal commits, so the act's own control may; a detour still may not
            await fp.act({ kind: "click" }, failed, { goal: "send it", timeoutMs: 1_000 });
          } finally {
            title = await fp.page.title();
          }
        },
      });
      await runner.run(step, undefined).catch(() => undefined);
      return { title, kept: fixes.list().length };
    };
    expect(await run(false)).toEqual({ title: "t", kept: 0 });
    expect(await run(true)).toEqual({ title: "t", kept: 0 });
  }, 60_000);

  describe("a click that commits, in an act that does not", () => {
    const run = async (o: {
      goal: string;
      recorded?: string;
      hints: Hints;
      kept?: boolean;
    }): Promise<{ title: string; asked: number; kept: number }> => {
      const url = `${await ready}send`;
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-commit-"));
      const failed = { role: "button", name: o.recorded ?? "Next" };
      const fixes = memoryFixes();
      if (o.kept)
        fixes.learn({
          site: "scratch",
          flow: "scratch/step",
          goal: o.goal,
          failed,
          hints: o.hints,
          reason: "kept by an older version",
          url,
          ok: true,
        });
      let asked = 0;
      let title = "";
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
          fixes,
          repairer: {
            id: "send",
            async propose() {
              asked += 1;
              return o.kept ? null : { hints: o.hints, reason: "renamed" };
            },
          },
        },
      );
      const step = defineFlow<undefined, void>({
        site: "scratch",
        name: "step",
        async run(fp) {
          await fp.open(url);
          try {
            await fp.act({ kind: "click" }, failed, { goal: o.goal, timeoutMs: 1_000 });
          } finally {
            title = await fp.page.title();
          }
        },
      });
      await runner.run(step, undefined).catch(() => undefined);
      return { title, asked, kept: fixes.list().length };
    };
    const send = { role: "button", name: "Send" };

    it("is refused from a repair, by its hints or by the words on the control", async () => {
      expect(await run({ goal: "go on", hints: send })).toMatchObject({ title: "t", asked: 1 });
      expect(await run({ goal: "go on", hints: { id: "s" } })).toMatchObject({ title: "t" });
    }, 60_000);

    it("is refused from a kept fix, which is dropped", async () => {
      expect(await run({ goal: "go on", hints: send, kept: true })).toEqual({
        title: "t",
        asked: 1,
        kept: 0,
      });
    }, 60_000);

    it("runs when the goal or the recorded control says it commits", async () => {
      expect(await run({ goal: "send it", hints: send })).toMatchObject({ title: "sent" });
      expect(
        await run({ goal: "go on", recorded: "Submit", hints: send, kept: true }),
      ).toMatchObject({ title: "sent", asked: 0 });
    }, 60_000);
  });
});
