import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { tileNames } from "../src/auth/sign-in-kit.js";
import { defineFlow, type FlowPage, flowRunner } from "../src/browser/flow.js";
import type { Repairer } from "../src/browser/repair.js";
import {
  fileScreens,
  landmark,
  memoryScreens,
  reshape,
  type Screen,
  type ScreenHelp,
  type ScreenReader,
  urlShape,
  type Walk,
  walk,
} from "../src/browser/screens.js";
import { NeedsHuman } from "../src/browser/session.js";
import { fakeSite } from "./site-fakes.js";

describe("screens", () => {
  it("shapes URLs and blurs landmarks so a page matches across ids and names", () => {
    expect(urlShape("https://dash.cloudflare.com/4f3a9c0e4f3a9c0e4f3a9c0e4f3a9c0e/home?x=1")).toBe(
      "dash.cloudflare.com/*/home",
    );
    expect(urlShape("https://x.com/i/flow/login/")).toBe("x.com/i/flow/login");
    expect(urlShape("https://api-1a2b.duosecurity.com/prompt/AB3CD4EF5GH6JK7LM8NP")).toBe(
      "api-1a2b.duosecurity.com/prompt/*",
    );
    expect(urlShape("https://x.com/oauth2callback/V2")).toBe("x.com/oauth2callback/V2");
    // A journal kept under an older rule: its looks are shaped as now when a walk is built.
    expect(
      reshape({ url: "api-1a2b.duosecurity.com/prompt/AB3CD4EF5GH6JK7LM8NP", landmarks: ["x"] }),
    ).toEqual({ url: "api-1a2b.duosecurity.com/prompt/*", landmarks: ["x"] });
    expect(landmark("Continue as will@gmail.com  using Google")).toBe(
      "continue as <address> using google",
    );
    expect(landmark("Order #4821 shipped")).toBe("order ## shipped");
  });

  it("reads a saved account tile's label, cut short or whole", () => {
    const at = /continue as (.+?) using google/i;
    expect(tileNames("Continue as will@gmail.com using Google", at, "will@gmail.com")).toBe(true);
    expect(tileNames("Continue as wi… using Google", at, "will@gmail.com")).toBe(true);
    expect(tileNames("Continue as wi…@gmail.com using Google", at, "will@gmail.com")).toBe(true);
    expect(tileNames("Continue as wi… using Google", at, "bob@gmail.com")).toBe(false);
    expect(tileNames("Continue as will@gmail.com using Google", at, "will@gmail.co")).toBe(false);
    expect(tileNames("Sign in", at, "will@gmail.com")).toBe(false);
  });

  it("keeps learned pages by site, matched by URL shape and landmarks; a walk's screen over a click", () => {
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-screens-"));
    const file = join(dir, "screens.json");
    const learned = fileScreens(file);
    const look = {
      url: "x.com/login",
      landmarks: ["heading welcome", "button next", "field email"],
    };
    learned.keep({
      site: "x@wren",
      url: "x.com/login",
      landmarks: ["button next", "field email"],
      click: { role: "button", name: "Next" },
      reason: "a card",
    });
    learned.keep({
      site: "x",
      url: "x.com/login",
      landmarks: ["heading welcome", "button next"],
      walk: "sign-in",
      screen: "welcome",
      reason: "renamed",
    });
    learned.keep({
      site: "x",
      url: "x.com/login",
      landmarks: ["heading gone", "button next"],
      walk: "sign-in",
      screen: "other",
      reason: "",
    });
    // Too bare to tell apart: not kept.
    learned.keep({
      site: "x",
      url: "x.com/",
      landmarks: ["button ok"],
      click: { text: "ok" },
      reason: "",
    });
    expect(learned.list().map((r) => r.site)).toEqual(["x", "x", "x"]);
    expect(fileScreens(file).find("x@wren", "sign-in", look)?.screen).toBe("welcome");
    expect(learned.find("x", "other-walk", look)?.click).toEqual({ role: "button", name: "Next" });
    expect(learned.find("x", null, look)?.click).toEqual({ role: "button", name: "Next" });
    expect(learned.find("x", null, { ...look, url: "x.com/home" })).toBeNull();
    expect(learned.find("y", null, look)).toBeNull();
    expect(learned.has("x@wren")).toBe(true);
    expect(learned.forget("x")).toBe(3);
    expect(learned.has("x")).toBe(false);
  });

  const helpOf = (
    learned = memoryScreens(),
    reader: ScreenReader | null = null,
    landmarks = ["heading hello", "button continue"],
  ): ScreenHelp => ({
    look: async () => ({ url: "site.test/login", landmarks }),
    snapshot: async () => "button text=Continue",
    learned,
    reader,
  });

  const twoStep = (): Walk<{ fp: FlowPage }> => ({
    site: "site",
    name: "in",
    goal: "the home page",
    fail: (why) => {
      throw new Error(why);
    },
    screens: [
      { name: "home", looks: "home", at: /\/home$/, goal: true },
      {
        name: "welcome",
        looks: "a welcome card with Continue",
        shows: [{ role: "button", name: "Continue" }],
        act: ({ fp }) =>
          fp.act({ kind: "click" }, { role: "button", name: "Continue" }, { goal: "go on" }),
      },
      {
        name: "form",
        looks: "the form",
        shows: [{ role: "textbox", name: "Name" }],
        act: async ({ fp }) => {
          await fp.act(
            { kind: "fill", value: "w" },
            { role: "textbox", name: "Name" },
            { goal: "name" },
          );
          await fp.act({ kind: "click" }, { role: "button", name: "Send" }, { goal: "send" });
        },
      },
    ],
  });

  it("walks whichever screens come, in any order, to the goal", async () => {
    const s = fakeSite(
      {
        form: { has: ["textbox:Name", "button:Send"], on: { "click button:Send": "welcome" } },
        welcome: { has: ["button:Continue"], on: { "click button:Continue": "home" } },
        home: { url: "https://site.test/home", has: [] },
      },
      "form",
    );
    expect(await walk({ fp: s.fp }, twoStep())).toBe("home");
    expect(s.acts).toEqual(["fill Name=w", "click Send", "click Continue"]);
    s.go("welcome");
    expect(await walk({ fp: s.fp }, twoStep())).toBe("home");
  });

  it("the same screen three times running is stuck", async () => {
    const s = fakeSite({ welcome: { has: ["button:Continue"] } }, "welcome");
    await expect(walk({ fp: s.fp }, twoStep())).rejects.toThrow(/stuck on "welcome"/);
    expect(s.acts.length).toBe(2);
  });

  it("an unknown page: learned first, then the model names a known screen, and the answer is kept", async () => {
    const s = fakeSite(
      {
        // A redesign: the Continue button is now "Go on"; no screen shows it.
        card: { has: ["button:Go on"], on: { "click button:Go on": "home" } },
        home: { url: "https://site.test/home", has: [] },
      },
      "card",
    );
    const bare = { fp: s.fp };
    await expect(walk(bare, { ...twoStep(), fail: undefined })).rejects.toThrow(NeedsHuman);
    const asked: string[] = [];
    const reader: ScreenReader = {
      id: "fake",
      async read(req) {
        asked.push(req.known.map((k) => k.name).join(","));
        return { click: { role: "button", name: "Go on" }, reason: "a card in the way" };
      },
    };
    const learned = memoryScreens();
    s.fp.screens = helpOf(learned, reader);
    expect(await walk(bare, twoStep())).toBe("home");
    expect(asked).toEqual(["home,welcome,form"]);
    expect(learned.list()[0]).toMatchObject({
      site: "site",
      url: "site.test/login",
      click: { role: "button", name: "Go on" },
    });
    // Next time: no model.
    s.go("card");
    expect(await walk(bare, twoStep())).toBe("home");
    expect(asked.length).toBe(1);
    expect(learned.list()[0]?.used).toBe(1);
  });

  it("the model may only pick from the list, and never a click that commits", async () => {
    const s = fakeSite({ card: { has: ["button:Confirm order", "button:Continue"] } }, "card");
    const bare = { fp: s.fp };
    const walkOf = (reader: ScreenReader) => {
      s.fp.screens = helpOf(memoryScreens(), reader);
      // A walk that knows no screen with Continue: everything here is unknown.
      return walk(bare, {
        ...twoStep(),
        screens: [twoStep().screens[0] as Screen<{ fp: FlowPage }>],
      });
    };
    await expect(
      walkOf({ id: "x", read: async () => ({ screen: "checkout", reason: "" }) }),
    ).rejects.toThrow(/does not know/);
    await expect(
      walkOf({
        id: "x",
        read: async () => ({ click: { role: "button", name: "Confirm order" }, reason: "" }),
      }),
    ).rejects.toThrow(/does not know/);
    expect(s.acts).toEqual([]);
  });

  it("a click whose control commits by its own words is not pressed, the model's or a kept one", async () => {
    const s = fakeSite({ card: { has: ["button:Go"] } }, "card");
    const click = { role: "button", name: "Go" };
    const learned = memoryScreens();
    const help = (reader: ScreenReader | null): ScreenHelp => ({
      ...helpOf(learned, reader),
      // the control says "Place order"; its hints do not
      commits: async () => true,
    });
    s.fp.screens = help({ id: "x", read: async () => ({ click, reason: "" }) });
    await expect(walk({ fp: s.fp }, twoStep())).rejects.toThrow(/does not know/);
    learned.keep({
      site: "site",
      url: "site.test/login",
      landmarks: ["heading hello", "button continue"],
      click,
      reason: "kept by an older version",
    });
    s.fp.screens = help(null);
    await expect(walk({ fp: s.fp }, twoStep())).rejects.toThrow(/does not know/);
    expect(learned.list()).toEqual([]);
    expect(s.acts).toEqual([]);
  });

  it("the model never picks a screen whose act is irreversible", async () => {
    const send = {
      name: "send",
      looks: "the last page, with a send button",
      irreversible: true,
      shows: [{ role: "button", name: "Send it" }],
      act: ({ fp }: { fp: FlowPage }) =>
        fp.act({ kind: "click" }, { role: "button", name: "Go" }, { goal: "send" }),
    } satisfies Screen<{ fp: FlowPage }>;
    const s = fakeSite({ card: { has: ["button:Go"] } }, "card");
    const asked: string[] = [];
    s.fp.screens = helpOf(memoryScreens(), {
      id: "x",
      async read(req) {
        asked.push(req.known.map((k) => k.name).join(","));
        return { screen: "send", reason: "looks like the last page" };
      },
    });
    await expect(
      walk({ fp: s.fp }, { ...twoStep(), screens: [...twoStep().screens, send] }),
    ).rejects.toThrow(/does not know/);
    expect(asked).toEqual(["home,welcome,form"]);
    expect(s.acts).toEqual([]);
  });

  it("the model never picks a screen that types a secret; a kept row still may", async () => {
    const pw = {
      name: "password",
      looks: "a password box",
      secret: true,
      shows: [{ role: "textbox", name: "Password" }],
      act: ({ fp }: { fp: FlowPage }) =>
        fp.act(
          { kind: "fill", value: "pw" },
          { role: "textbox", name: "Passcode" },
          { goal: "pw" },
        ),
    } satisfies Screen<{ fp: FlowPage }>;
    const withPw = (): Walk<{ fp: FlowPage }> => ({
      ...twoStep(),
      screens: [...twoStep().screens, pw],
    });
    // A redesign renamed the box: no screen's check matches.
    const s = fakeSite({ card: { has: ["textbox:Passcode"] } }, "card");
    const asked: string[] = [];
    const reader: ScreenReader = {
      id: "x",
      async read(req) {
        asked.push(req.known.map((k) => k.name).join(","));
        return { screen: "password", reason: "looks like the password page" };
      },
    };
    s.fp.screens = helpOf(memoryScreens(), reader);
    await expect(walk({ fp: s.fp }, withPw())).rejects.toThrow(/does not know/);
    expect(asked).toEqual(["home,welcome,form"]);
    expect(s.acts).toEqual([]);

    // A row a person kept (teach) names the secret screen: it runs.
    const learned = memoryScreens();
    learned.keep({
      site: "site",
      url: "site.test/login",
      landmarks: ["heading hello", "button continue"],
      walk: "in",
      screen: "password",
      reason: "taught",
    });
    s.fp.screens = helpOf(learned, reader);
    // the page never changes: the walk calls it stuck after the fills
    await expect(walk({ fp: s.fp }, withPw())).rejects.toThrow(/stuck on "password"/);
    expect(new Set(s.acts)).toEqual(new Set(["fill Passcode=pw"]));
    expect(asked.length).toBe(1);
  });

  it("a learned answer that stops working is dropped", async () => {
    const s = fakeSite({ card: { has: ["button:Later"] } }, "card");
    const learned = memoryScreens();
    learned.keep({
      site: "site",
      url: "site.test/login",
      landmarks: ["heading hello", "button continue"],
      click: { role: "button", name: "Go on" },
      reason: "",
    });
    s.fp.screens = helpOf(learned);
    await expect(walk({ fp: s.fp }, twoStep())).rejects.toThrow(/nothing matches/);
    expect(learned.list()).toEqual([]);
  });

  describe("interrupts in the runner", () => {
    const server = createServer((q, r) =>
      r.writeHead(200, { "content-type": "text/html" }).end(
        q.url === "/banner"
          ? // A cookie dialog over the whole page; the button under it.
            `<title>t</title><h1>Shop</h1><button onclick="document.title='paid'">Pay now</button>
             <div role="dialog" class="cookie-notice" style="position:fixed;inset:0;background:#fff8">We use cookies. <button onclick="this.parentElement.remove()">Reject all</button><button>Accept all</button></div>`
          : q.url === "/plain"
            ? `<title>t</title><h1>Shop</h1><button onclick="document.title='paid'">Pay now</button>`
            : q.url === "/notify"
              ? // Instagram's notifications dialog over the button: the button shows, its clicks land on the dialog.
                `<title>t</title><h1>Home</h1><button onclick="document.title='paid'">Pay now</button>
               <div role="dialog" style="position:fixed;inset:0;background:#fff8"><h2>Turn on Notifications</h2><button>Turn On</button><button onclick="this.parentElement.remove()">Not Now</button></div>`
              : // A screen in the way: "Pay now" shows only after "Continue".
                `<title>t</title><h1>Checkout</h1><button onclick="this.remove();document.getElementById('p').hidden=false">Continue</button><button id=p hidden onclick="document.title='paid'">Pay now</button>`,
      ),
    );
    const ready = new Promise<string>((ok) =>
      server.listen(0, "127.0.0.1", () =>
        ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`),
      ),
    );
    afterAll(() => server.close());
    const runnerIn = (dir: string, extra: Parameters<typeof flowRunner>[1]) =>
      flowRunner(
        {
          tier: "local",
          engine: "chromium",
          profilesDir: join(dir, "profiles"),
          artifactsDir: join(dir, "artifacts"),
          headless: true,
        },
        { pace: null, ...extra },
      );
    const pay = (url: string) =>
      defineFlow<undefined, string>({
        site: "scratch",
        name: "pay",
        async run(fp) {
          await fp.open(url);
          await fp.act(
            { kind: "click" },
            { role: "button", name: "Pay now" },
            { goal: "pay", timeoutMs: 3_000 },
          );
          return fp.page.title();
        },
      });
    const never: Repairer = {
      id: "never",
      propose: async () => {
        throw new Error("the model was asked");
      },
    };

    it("a cookie banner is declined before the step, with no model", async () => {
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-banner-"));
      const runner = runnerIn(dir, { repairer: never });
      expect(await runner.run(pay(`${await ready}banner`), undefined)).toBe("paid");
    }, 60_000);

    it("a notifications dialog over the control is closed with Not Now, with no model", async () => {
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-notify-"));
      const runner = runnerIn(dir, { repairer: never });
      expect(await runner.run(pay(`${await ready}notify`), undefined)).toBe("paid");
    }, 60_000);

    it("a click learned on the site gets every flow past that screen, with no model", async () => {
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-learned-"));
      const learned = memoryScreens();
      const url = `${await ready}screen`;
      learned.keep({
        site: "scratch",
        url: urlShape(url),
        landmarks: ["heading checkout", "button continue"],
        click: { role: "button", name: "Continue" },
        reason: "a screen before the form",
      });
      const runner = runnerIn(dir, { repairer: never, learnedScreens: learned });
      expect(await runner.run(pay(url), undefined)).toBe("paid");
      expect(learned.list()[0]?.used).toBe(1);
    }, 60_000);

    it("a learned click on a control that commits by its own words is dropped, never pressed", async () => {
      const learned = memoryScreens();
      const url = `${await ready}plain`;
      learned.keep({
        site: "scratch",
        url: urlShape(url),
        landmarks: ["heading shop", "button pay now"],
        click: { css: "button" },
        reason: "kept by an older version",
      });
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-learned-"));
      const runner = runnerIn(dir, { learnedScreens: learned });
      let title = "";
      const flow = defineFlow<undefined, void>({
        site: "scratch",
        name: "missing",
        async run(fp) {
          await fp.open(url);
          await fp.has({ role: "button", name: "Gone" }, 2_000);
          title = await fp.page.title();
        },
      });
      await runner.run(flow, undefined);
      expect(title).toBe("t");
      expect(learned.list()).toEqual([]);
    }, 60_000);

    it("a wait for a control gets past a learned screen too, not only an act", async () => {
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-has-"));
      const learned = memoryScreens();
      const url = `${await ready}screen`;
      learned.keep({
        site: "scratch",
        url: urlShape(url),
        landmarks: ["heading checkout", "button continue"],
        click: { role: "button", name: "Continue" },
        reason: "a screen before the form",
      });
      const guard = defineFlow<undefined, boolean>({
        site: "scratch",
        name: "guard",
        async run(fp) {
          await fp.open(url);
          return fp.has({ role: "button", name: "Pay now" }, 3_000);
        },
      });
      const runner = runnerIn(dir, { repairer: never, learnedScreens: learned });
      expect(await runner.run(guard, undefined)).toBe(true);
    }, 60_000);

    it("a repair's detour is kept for the whole site", async () => {
      const dir = mkdtempSync(join(tmpdir(), "autobrowse-detour-"));
      const learned = memoryScreens();
      const repairer: Repairer = {
        id: "detour",
        propose: async (req) =>
          req.detours?.length
            ? { hints: { role: "button", name: "Pay now" }, reason: "behind a screen" }
            : {
                hints: { role: "button", name: "Continue" },
                reason: "a screen first",
                detour: true,
              },
      };
      const url = `${await ready}screen`;
      expect(
        await runnerIn(dir, { repairer, learnedScreens: learned }).run(pay(url), undefined),
      ).toBe("paid");
      expect(learned.list()[0]).toMatchObject({
        site: "scratch",
        url: urlShape(url),
        landmarks: ["heading checkout", "button continue"],
        click: { role: "button", name: "Continue" },
      });
      // Another flow on the site, another run: the model is never asked.
      const other = defineFlow<undefined, string>({ ...pay(url), name: "pay-again" });
      expect(
        await runnerIn(dir, { repairer: never, learnedScreens: learned }).run(other, undefined),
      ).toBe("paid");
    }, 90_000);
  });
});
