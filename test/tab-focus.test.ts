import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, chromium, type Page } from "playwright";
import { afterEach, describe, expect, it } from "vitest";
import { backgroundPage } from "../src/browser/own-tabs.js";
import { tabFocusOf, watchTabFocus } from "../src/browser/tab-focus.js";
import { virtualAuthenticator } from "../src/browser/webauthn.js";

const HTML =
  "data:text/html,<button onclick=\"this.textContent='hit'\">b</button><input id=i><p style='height:3000px'>x</p><a id=l href='%23x'>l</a>";
const state = (p: Page) => p.evaluate(() => [document.visibilityState, document.hasFocus()]);
const settle = () => new Promise((r) => setTimeout(r, 150));
const rafRuns = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<boolean>((res) => {
        const to = setTimeout(() => res(false), 500);
        requestAnimationFrame(() => {
          clearTimeout(to);
          res(true);
        });
      }),
  );

// Real Chrome, as sessions run it: Playwright's headless shell has no tab visibility at all.
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

describe.runIf(existsSync(CHROME))("tab focus: one visible tab per headless context", () => {
  let context: BrowserContext;
  let dir = "";
  afterEach(async () => {
    await context?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const open = async () => {
    dir = mkdtempSync(join(tmpdir(), "tab-focus-"));
    context = await chromium.launchPersistentContext(dir, { headless: true, channel: "chrome" });
    const a = context.pages()[0] ?? (await context.newPage());
    const focus = watchTabFocus(context, a);
    expect(focus, "Playwright's internals moved: tab-focus is off").not.toBeNull();
    const z = await context.newPage();
    await settle();
    await focus?.activate(a);
    await a.goto(HTML);
    await z.goto(HTML);
    await settle();
    return { a, z, focus: focus as NonNullable<typeof focus> };
  };

  it("hides every tab but the active one, with real events", async () => {
    const { a, z, focus } = await open();
    expect(focus.active()).toBe(a);
    expect(await state(a)).toEqual(["visible", true]);
    expect(await state(z)).toEqual(["hidden", false]);
    expect(await rafRuns(z)).toBe(false);
    expect(tabFocusOf(context)).toBe(focus);
  });

  it("makes a tab active before the agent acts in it: a click in a hidden tab passes", async () => {
    const { a, z, focus } = await open();
    await a.evaluate(() => {
      (window as unknown as { seen: string[] }).seen = [];
      document.addEventListener("visibilitychange", () =>
        (window as unknown as { seen: string[] }).seen.push(document.visibilityState),
      );
      addEventListener("blur", () => (window as unknown as { seen: string[] }).seen.push("blur"));
    });
    await z.click("button", { timeout: 3000 });
    expect(await z.textContent("button")).toBe("hit");
    expect(focus.active()).toBe(z);
    await settle();
    expect(await state(a)).toEqual(["hidden", false]);
    expect(await a.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(
      expect.arrayContaining(["hidden", "blur"]),
    );
    await a.locator("#l").scrollIntoViewIfNeeded({ timeout: 3000 });
    expect(focus.active()).toBe(a);
  });

  it("stays hidden with the passkey authenticator on every tab (its own pin would show them)", async () => {
    const { a, z, focus } = await open();
    virtualAuthenticator(context);
    const y = await context.newPage();
    await y.goto(HTML);
    await settle();
    const shown = [];
    for (const p of [a, z, y]) if ((await state(p))[0] === "visible") shown.push(p);
    expect(shown).toEqual([focus.active()]);
  });

  it("keeps a hidden tab hidden through a reload and a navigation", async () => {
    const { z } = await open();
    await z.reload();
    expect(await state(z)).toEqual(["hidden", false]);
    await z.goto(`${HTML}<i>2</i>`);
    expect(await state(z)).toEqual(["hidden", false]);
  });

  it("finishes typing when the agent switches tabs mid-type", async () => {
    const { a, z } = await open();
    const typing = z.locator("#i").pressSequentially("abcdef", { delay: 30 });
    await settle();
    await a.click("button");
    await typing;
    expect(await z.inputValue("#i")).toBe("abcdef");
  });

  it("keeps a viewed tab visible beside the active one, and hides it when the view leaves", async () => {
    const { z, focus } = await open();
    await focus.view(z, true);
    expect((await state(z))[0]).toBe("visible");
    expect(await rafRuns(z)).toBe(true);
    await focus.view(z, false);
    expect((await state(z))[0]).toBe("hidden");
  });

  it("keeps a read tab visible, and its acts leave the agent's tab in front", async () => {
    const { a, focus } = await open();
    const read = await backgroundPage(context, a);
    await read.goto(HTML);
    expect((await state(read))[0]).toBe("visible");
    await read.click("button", { timeout: 3000 });
    expect(focus.active()).toBe(a);
    expect((await state(a))[0]).toBe("visible");
  });

  it("makes a tab active for the mouse, the keyboard and a rAF wait", async () => {
    const { a, z, focus } = await open();
    const box = await z.locator("button").boundingBox();
    await z.mouse.click((box?.x ?? 0) + 2, (box?.y ?? 0) + 2);
    expect(await z.textContent("button")).toBe("hit");
    expect(focus.active()).toBe(z);
    await a.keyboard.press("Tab");
    expect(focus.active()).toBe(a);
    await z.waitForFunction(() => true, undefined, { timeout: 3000 });
    expect(focus.active()).toBe(z);
    await a.locator("button").screenshot({ timeout: 3000 });
    expect(focus.active()).toBe(a);
    await z.screenshot(); // a page's screenshot is a read: no switch
    expect(focus.active()).toBe(a);
  });

  it("keeps a hidden tab hidden across a cross-site navigation", async () => {
    const server: Server = createServer((_q, r) => {
      r.setHeader("content-type", "text/html");
      r.end("<p>x</p>");
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const port = (server.address() as { port: number }).port;
    try {
      const { z } = await open();
      await z.goto(`http://localhost:${port}/`);
      expect(await state(z)).toEqual(["hidden", false]);
      await z.goto(`http://127.0.0.1:${port}/`);
      expect(await state(z)).toEqual(["hidden", false]);
    } finally {
      server.close();
    }
  });

  it("shows the front tab Chrome picks when the active popup closes", async () => {
    const { a, z, focus } = await open();
    const [pop] = await Promise.all([
      context.waitForEvent("page"),
      a.evaluate(() => void window.open("about:blank", "_blank")),
    ]);
    await pop.click("body");
    expect(focus.active()).toBe(pop);
    await pop.close();
    await settle();
    const left = focus.active();
    expect([a, z]).toContain(left);
    expect((await state(left as Page))[0]).toBe("visible");
    expect(await rafRuns(left as Page)).toBe(true);
  });

  it("moves off a closed active tab, and puts Playwright's pin back on stop", async () => {
    const { z, focus } = await open();
    await z.click("button");
    await z.close();
    await settle();
    expect(focus.active()).not.toBe(z);
    const y = await context.newPage();
    await y.goto(HTML);
    await settle();
    focus.stop();
    await settle();
    expect(await state(y)).toEqual(["visible", true]);
    expect(tabFocusOf(context)).toBeUndefined();
  });
});
