import { type Browser, chromium, type Page } from "playwright";
import { describe, expect, it } from "vitest";
import { handsLog } from "../src/browser/film.js";
import type { Command } from "../src/explore/commands.js";
import {
  type Geometry,
  overlayFor,
  type Steer,
  scriptOf,
  traceRow,
} from "../src/explore/overlay.js";
import type { HostEvent, OverlayHost } from "../src/explore/overlay-host.js";

const PAGE = `<button onclick="this.textContent='Hit'">Save</button><a href="#x">Docs</a>`;
const row = { cmd: "click", what: "Save", ok: true, ms: 12, note: "" };

/**
 * The native window as a page: `html` loads it, `js` runs in it, its `postMessage` comes back
 * as the host's `js` line. What the WKWebView does, in Chromium.
 */
async function webHost(browser: Browser) {
  const view = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const sent: Array<{ t: string; [k: string]: unknown }> = [];
  const fns: Array<(e: HostEvent) => void> = [];
  const rects: number[][] = [];
  const posts: Array<Record<string, unknown>> = [];
  let chain: Promise<unknown> = Promise.resolve();
  let made = 0;
  let closed = false;
  await view.exposeBinding("__post", (_s, m: { rect: number[]; [k: string]: unknown }) => {
    const { rect, ...rest } = m;
    rects.push(rect);
    posts.push(rest);
    for (const fn of fns) fn({ t: "js", ...rest });
  });
  await view.addInitScript(
    "window.webkit = { messageHandlers: { host: { postMessage: (m) => window.__post(m) } } }",
  );
  let html = "";
  // a navigation, not setContent: init scripts (the webkit stub) run only on a new document
  await view.route("https://panel.test/", (r) =>
    r.fulfill({ contentType: "text/html", body: html }),
  );
  const errors: unknown[] = [];
  const queue = (fn: () => Promise<unknown>) => {
    chain = chain.then(fn).catch((e) => errors.push(e));
  };
  const host: OverlayHost = {
    send(o) {
      sent.push(o);
      if (o.t === "html")
        queue(() => {
          html = o.html as string;
          return view.goto("https://panel.test/");
        });
      else if (o.t === "js") queue(() => view.evaluate(o.js as string));
    },
    on(fn) {
      fns.push(fn);
    },
    close() {
      closed = true;
    },
  };
  return {
    view,
    sent,
    rects,
    /** What the panel posted, as the native host reads it (`key` is the host's own). */
    posts,
    emit: (e: HostEvent) => {
      for (const fn of fns) fn(e);
    },
    factory: async () => {
      made++;
      return host;
    },
    /** Every line sent so far has run in the view. */
    idle: async () => {
      await chain;
      if (errors.length) throw errors[0];
      await view.evaluate("0");
    },
    get made() {
      return made;
    },
    get closed() {
      return closed;
    },
  };
}

const FAKE_GEO: Geometry = {
  pid: 1,
  windowId: 7,
  bounds: { x: 0, y: 0, w: 1000, h: 800 },
  view: { outerW: 1000, outerH: 800, innerW: 1000, innerH: 700, dpr: 1 },
};
const geo =
  (g: Partial<Geometry["view"]> = {}) =>
  async () => ({
    ...FAKE_GEO,
    view: { ...FAKE_GEO.view, ...g },
  });

/** A button's centre in the panel, by its action. */
const btnAt = (view: Page, a: string) =>
  view.evaluate<{ x: number; y: number }>(
    `(() => { const r = [...ui.tuiEl.querySelectorAll('[data-a]')].find((b) => b.getAttribute('data-a') === '${a}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
/** Running animations done: a button's spot holds still. */
const settled = (view: Page) =>
  view.evaluate(
    "Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => 0)))",
  );
const panelBox = (view: Page) =>
  view.evaluate("ui.tuiEl.getBoundingClientRect().toJSON()") as Promise<DOMRect>;

/** A page that counts every way it could notice us. */
const TRAPS = `${PAGE}<script>
  window.hits = { mut: 0, read: 0, ev: 0 };
  new MutationObserver((l) => hits.mut += l.length).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  for (const k of ['innerHeight', 'innerWidth', 'outerHeight', 'outerWidth', 'devicePixelRatio', 'screenX', 'screenY']) {
    const d = Object.getOwnPropertyDescriptor(window, k);
    Object.defineProperty(window, k, { configurable: true, get() { hits.read++; return d.get.call(window); } });
  }
  for (const k of ['focus', 'blur', 'scroll', 'resize', 'pointerdown', 'pointermove', 'mousedown', 'mousemove', 'click', 'keydown', 'wheel'])
    addEventListener(k, () => hits.ev++, true);
  document.addEventListener('visibilitychange', () => hits.ev++);
  window.globals = 0;
  globals = Object.keys(window).length;
</script>`;

describe("headed overlay, out of the page", () => {
  it("leaves nothing in the page: no node, global, main-world read or event; shots and aria unchanged", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
      await page.setContent(TRAPS);
      let requests = 0;
      page.on("request", () => requests++);
      const aria = await page.locator("body").ariaSnapshot();
      const shot = await page.screenshot();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory });
      const drawn = await o.set(page, {
        goal: "save the form",
        step: "1 of 25",
        thought: "the Save button submits it",
        refs: [
          { n: 1, hints: { role: "button", name: "Save" } },
          { n: 2, hints: { role: "link", name: "Docs" } },
          { n: 3, hints: { role: "button", name: "Gone" } },
        ],
      });
      // A ref whose control is not there gets no box.
      expect(drawn).toEqual({ drawn: true, boxes: 2 });
      await o.begin(page, "click");
      await o.flash(page, { role: "button", name: "Save" }, "click: save", "save the draft");
      await o.end(page, row);
      await o.marked(page, [{ n: 1, box: { x: 1, y: 2, w: 3, h: 4 } }]);
      await o.after(page);
      await h.idle();
      // The window got the drawing and the geometry, read in an isolated world.
      expect(await h.view.evaluate("ui.s.thought")).toBe("save the draft");
      const view = h.sent.find((m) => m.t === "view");
      expect(view).toMatchObject({ innerW: 800, innerH: 600 });
      expect(h.sent.find((m) => m.t === "target")).toBeTruthy();
      // The page saw nothing.
      expect(await page.evaluate("JSON.stringify(hits)")).toBe(
        JSON.stringify({ mut: 0, read: 0, ev: 0 }),
      );
      expect(requests).toBe(0);
      expect(await page.evaluate("Object.keys(window).length === globals")).toBe(true);
      expect(await page.evaluate("document.documentElement.outerHTML")).not.toMatch(/data-o|tui/);
      expect(await page.locator("body").ariaSnapshot()).toBe(aria);
      expect((await page.screenshot()).equals(shot)).toBe(true);
      await o.remove(page);
      expect(h.closed).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it("draws on pages that broke the in-page panel: strict CSP and Trusted Types, a hostile DOM, full screen", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      await page.route("https://tt.test/", (r) =>
        r.fulfill({
          contentType: "text/html",
          headers: {
            "content-security-policy":
              "require-trusted-types-for 'script'; style-src 'self'; script-src 'self'",
          },
          body: PAGE,
        }),
      );
      await page.goto("https://tt.test/");
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory });
      expect(await o.set(page, { goal: "x" })).toMatchObject({ drawn: true });
      await h.idle();
      expect(
        await h.view.evaluate(
          "[...ui.tuiEl.querySelectorAll('.bar [data-a]')].map((e) => e.getAttribute('data-a'))",
        ),
      ).toEqual(["hold", "look", "marks", "theme", "min"]);
      expect(await h.view.evaluate("getComputedStyle(ui.tuiEl).borderRadius")).toBe("14px");
      // A page that breaks the DOM and JSON for everyone, frame-busts, and goes full screen.
      // a navigation: the last page's Trusted Types would refuse setContent's write
      await page.route("https://hostile.test/", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: `<button id="fs" onclick="document.documentElement.requestFullscreen()">fs</button><script>
        if (top !== self) top.location = self.location;
        Element.prototype.attachShadow = () => { throw new Error('no'); };
        document.createElement = () => { throw new Error('no'); };
        JSON.stringify = () => 'x';
      </script>`,
        }),
      );
      await page.goto("https://hostile.test/");
      await o.after(page);
      await page.click("#fs");
      await page.waitForFunction("!!document.fullscreenElement");
      const before = h.sent.filter((m) => m.t === "view").length;
      await o.set(page, { thought: "in full screen" });
      await h.idle();
      expect(h.sent.filter((m) => m.t === "view").length).toBeGreaterThan(before);
      expect(await h.view.evaluate("ui.s.thought")).toBe("in full screen");
    } finally {
      await browser.close();
    }
  });

  it("the window says when it moved: the geometry is read again", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      let calls = 0;
      const o = overlayFor(true, {
        prefs: { look: "panel" },
        host: h.factory,
        geometry: async () => {
          calls++;
          return { ...FAKE_GEO, view: { ...FAKE_GEO.view, innerH: calls > 1 ? 800 : 700 } };
        },
      });
      await o.set(page, { goal: "x" });
      // the host says moved only after a found
      h.emit({ t: "found" });
      h.emit({ t: "moved" });
      await new Promise((r) => setTimeout(r, 50));
      expect(h.sent.filter((m) => m.t === "view").map((m) => m.innerH)).toEqual([700, 800]);
      // Lost: the next draw names the window again.
      h.emit({ t: "lost" });
      await new Promise((r) => setTimeout(r, 50));
      expect(h.sent.filter((m) => m.t === "target").length).toBe(2);
    } finally {
      await browser.close();
    }
  });

  it("boxes scale by the page's zoom over the window's", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, {
        prefs: { look: "panel" },
        host: h.factory,
        geometry: geo({ dpr: 2.5 }),
      });
      await o.marked(page, [{ n: 1, box: { x: 10, y: 10, w: 10, h: 10 } }]);
      await h.idle();
      expect(await h.view.evaluate("document.querySelector('.marks').style.transform")).toBe(
        "scale(2.5)",
      );
    } finally {
      await browser.close();
    }
  });

  it("minimized, the panel is a tab at the left edge, and the rect that takes the mouse is the tab's", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "save the form" });
      await o.end(page, row);
      await h.idle();
      const min = await btnAt(h.view, "min");
      await h.view.mouse.click(min.x, min.y);
      expect(await h.view.evaluate("[ui.min, ui.tuiEl]")).toEqual([true, null]);
      // the settled rect, after the tab's slide-in
      await expect.poll(() => h.rects.at(-1)?.[0]).toBe(0);
      expect(h.rects.at(-1)?.[2]).toBeLessThan(30);
      // A redraw from the session keeps it minimized; the tab brings it back.
      await o.end(page, row);
      await h.idle();
      await h.view.mouse.click(4, 350);
      expect(await h.view.evaluate("ui.min")).toBe(false);
      await expect.poll(() => h.rects.at(-1)?.[2]).toBe(460);
    } finally {
      await browser.close();
    }
  });

  it("asks a yes or no: Keep answers true, Not now false; a folded panel opens for it; off answers null", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "sign in" });
      await h.idle();
      const yes = o.ask(page, "Keep this sign-in for x@ada?", { ms: 20_000 });
      await expect.poll(() => h.view.evaluate("!!ui.tuiEl?.querySelector('.ask')")).toBe(true);
      expect(await h.view.evaluate("ui.tuiEl.querySelector('.ask .q').textContent")).toBe(
        "Keep this sign-in for x@ada?",
      );
      await settled(h.view);
      const k = await btnAt(h.view, "yes");
      await h.view.mouse.click(k.x, k.y);
      expect(await yes).toBe(true);
      await h.idle();
      expect(await h.view.evaluate("!!ui.tuiEl.querySelector('.ask')")).toBe(false);
      // folded: the question opens the panel
      const min = await btnAt(h.view, "min");
      await h.view.mouse.click(min.x, min.y);
      const no = o.ask(page, "Keep this one?", { ms: 20_000 });
      await expect.poll(() => h.view.evaluate("ui.min")).toBe(false);
      await expect.poll(() => h.view.evaluate("!!ui.tuiEl?.querySelector('.ask')")).toBe(true);
      await settled(h.view);
      const n = await btnAt(h.view, "no");
      await h.view.mouse.click(n.x, n.y);
      expect(await no).toBe(false);
      // unanswered in time: null
      expect(await o.ask(page, "late?", { ms: 50 })).toBeNull();
      expect(await overlayFor(false, { host: h.factory }).ask(page, "x")).toBeNull();
    } finally {
      await browser.close();
    }
  });

  it("the host died: the open question ends, a draw says why and starts no new one, overlay on does", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "post" });
      const asked = o.ask(page, "Post it?", { ms: 20_000 });
      await h.idle();
      h.emit({ t: "exit", code: 1 });
      expect(await asked).toBeNull();
      expect(await o.ask(page, "And now?", { ms: 20_000 })).toBeNull();
      await o.set(page, { goal: "next" });
      expect(h.made).toBe(1);
      expect(o.hostPid).toBeNull();
      expect(await o.toggle(page, true)).toEqual({ drawn: true });
      expect(h.made).toBe(2);
    } finally {
      await browser.close();
    }
  });

  it("asks queue: a second waits behind the first; an abort takes one away; an approval shows whole", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "post" });
      await h.idle();
      const draft = `${"A long post line. ".repeat(20)}\nsecond paragraph`;
      const stop = new AbortController();
      const first = o.ask(page, draft, { yes: "Approve", no: "Reject", whole: true, ms: 20_000 });
      const second = o.ask(page, "Keep this sign-in?", { ms: 20_000, signal: stop.signal });
      const q = "ui.tuiEl?.querySelector('.ask .q')?.textContent";
      await expect.poll(() => h.view.evaluate(q)).toBe(draft);
      expect(await h.view.evaluate("ui.tuiEl.querySelector('.ask .go.yes').textContent")).toBe(
        "Approve",
      );
      // the phone answered the second: it goes before it ever showed
      stop.abort();
      expect(await second).toBeNull();
      await settled(h.view);
      const k = await btnAt(h.view, "yes");
      await h.view.mouse.click(k.x, k.y);
      expect(await first).toBe(true);
      await h.idle();
      expect(await h.view.evaluate("!!ui.tuiEl.querySelector('.ask')")).toBe(false);
      // the next waits, then shows once the first is answered
      const a = o.ask(page, "first?", { ms: 20_000 });
      const b = o.ask(page, "second?", { ms: 20_000 });
      await expect.poll(() => h.view.evaluate(q)).toBe("first?");
      await settled(h.view);
      const n = await btnAt(h.view, "no");
      await h.view.mouse.click(n.x, n.y);
      expect(await a).toBe(false);
      await expect.poll(() => h.view.evaluate(q)).toBe("second?");
      await settled(h.view);
      const y = await btnAt(h.view, "yes");
      await h.view.mouse.click(y.x, y.y);
      expect(await b).toBe(true);
      // aborted before it is asked: null at once
      expect(await o.ask(page, "x", { signal: AbortSignal.abort() })).toBeNull();
    } finally {
      await browser.close();
    }
  });

  it("the cursor follows the page's hands: a glide, a ripple on release, a focus ring, a name pill; keys never cross", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      o.who("Ada", "#ff5a1f");
      await o.set(page, { goal: "save the form" });
      await h.idle();
      const t = Date.now();
      handsLog(page, { kind: "move", t, x: 40, y: 50 });
      handsLog(page, { kind: "move", t, x: 120, y: 90 });
      handsLog(page, { kind: "focus", t, box: { x: 100, y: 80, w: 60, h: 24 } });
      handsLog(page, { kind: "down", t, x: 120, y: 90 });
      handsLog(page, { kind: "up", t, x: 120, y: 90 });
      handsLog(page, { kind: "key", t, key: "s" });
      handsLog(page, { kind: "scroll", t, dy: 300 });
      await expect.poll(() => h.view.evaluate("ui.hx")).toBe(120);
      await h.idle();
      const hand = await h.view.evaluate<{
        shown: boolean;
        pill: string;
        colour: string;
        at: string;
        down: boolean;
      }>(
        `(() => { const n = document.querySelector('.hand'); return { shown: n.style.display !== 'none', pill: n.querySelector('.pill').textContent, colour: n.parentElement.style.getPropertyValue('--hand'), at: n.style.transform, down: n.classList.contains('down') }; })()`,
      );
      expect(hand).toEqual({
        shown: true,
        pill: "Ada",
        colour: "#ff5a1f",
        at: "translate(120px, 90px)",
        down: false,
      });
      expect(await h.view.evaluate("document.querySelectorAll('.hands .ripple').length")).toBe(1);
      expect(await h.view.evaluate("document.querySelectorAll('.hands .focus').length")).toBe(1);
      // every move goes, with its time; keys and scrolls are never sent
      const lines = h.sent.filter((m) => m.t === "js" && String(m.js).startsWith("ui.hand("));
      const sentHands = lines.flatMap(
        (m) => JSON.parse(String(m.js).slice(8, -1)) as Array<{ kind: string }>,
      );
      expect(sentHands.map((e) => e.kind)).toEqual(["move", "move", "focus", "down", "up"]);
      expect(JSON.stringify(h.sent)).not.toContain('"key":"s"');
      // another page's hands are not ours
      handsLog(await browser.newPage(), { kind: "move", t, x: 500, y: 500 });
      await new Promise((r) => setTimeout(r, 60));
      expect(await h.view.evaluate("ui.hx")).toBe(120);
    } finally {
      await browser.close();
    }
  });

  it("the cursor replays a clump of moves at the hands' own times, and arcs only a jump with no path between", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "save the form" });
      await h.idle();
      // a reach of 400 px in 14 ms steps, sent as one clump: drawn over its 280 ms, never as one jump
      const t = Date.now();
      for (let i = 0; i <= 20; i++)
        handsLog(page, { kind: "move", t: t + i * 14, x: 20 * i, y: 100 });
      await h.idle();
      await expect.poll(() => h.view.evaluate("ui.hx")).toBeGreaterThan(0);
      expect(await h.view.evaluate("ui.hx")).toBeLessThan(400);
      await expect.poll(() => h.view.evaluate("ui.hx")).toBe(400);
      expect(await h.view.evaluate("document.querySelector('.hand').getAnimations().length")).toBe(
        0,
      );
      // a quiet hand that lands 300 px away with no path flies there
      await new Promise((r) => setTimeout(r, 300));
      handsLog(page, { kind: "down", t: Date.now(), x: 400, y: 400 });
      await h.idle();
      await expect.poll(() => h.view.evaluate("ui.hy")).toBe(400);
      expect(await h.view.evaluate("document.querySelector('.hand').getAnimations().length")).toBe(
        1,
      );
    } finally {
      await browser.close();
    }
  });

  it("a late batch never lags the cursor for the rest of the session; a late press plays at once", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "save the form" });
      await h.idle();
      // a stall: this move lands 600 ms after its time
      handsLog(page, { kind: "move", t: Date.now() - 600, x: 10, y: 10 });
      await h.idle();
      await expect.poll(() => h.view.evaluate("ui.hx")).toBe(10);
      // drained: the clock re-anchors, so the next act is not 600 ms behind
      await expect.poll(() => h.view.evaluate("ui.off")).toBeNull();
      // a click logged after the fact (down back-dated by the hold): its ripple is up at once
      const up = Date.now();
      handsLog(page, { kind: "down", t: up - 150, x: 30, y: 30 });
      handsLog(page, { kind: "up", t: up, x: 30, y: 30 });
      await h.idle();
      const shown = await h.view.evaluate<number>(
        "new Promise((r) => { const s = performance.now(); const f = () => document.querySelector('.hands .ripple') ? r(performance.now() - s) : requestAnimationFrame(f); f(); })",
      );
      expect(shown).toBeLessThan(150);
    } finally {
      await browser.close();
    }
  });

  it("Pause and Resume steer the agent; a note is Queued, then Read once an answer took it", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      const got: Steer[] = [];
      o.onSteer((s) => got.push(s));
      await o.set(page, { goal: "save the form" });
      await h.idle();
      await settled(h.view);
      const p = await btnAt(h.view, "hold");
      await h.view.mouse.click(p.x, p.y);
      await expect.poll(() => got).toEqual([{ pause: true }]);
      await o.held(page, { since: Date.now(), arming: false });
      await h.idle();
      expect(await h.view.evaluate("ui.tuiEl.querySelector('.held .q').textContent")).toMatch(
        /^Paused/,
      );
      // the held line's Resume
      const r = await h.view.evaluate<{ x: number; y: number }>(
        "(() => { const b = ui.tuiEl.querySelector('.held .go').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()",
      );
      await h.view.mouse.click(r.x, r.y);
      await expect.poll(() => got).toEqual([{ pause: true }, { pause: false }]);
      await o.held(page, null);
      await h.idle();
      expect(await h.view.evaluate("!!ui.tuiEl.querySelector('.held')")).toBe(false);
      // the note box: asks for the keyboard, sends on Enter, shows Queued
      const waiting = o.nextNote(5000);
      await h.view.click(".say");
      await expect.poll(() => h.posts.some((m) => m.key === true)).toBe(true);
      await h.view.keyboard.type("use the second account");
      await h.view.keyboard.press("Enter");
      await expect.poll(() => got.at(-1)).toEqual({ note: "use the second account" });
      const before = h.posts.length;
      await h.view.keyboard.press("Escape");
      // another post can land after the key one
      await expect.poll(() => h.posts.slice(before).some((m) => m.key === false)).toBe(true);
      expect(await h.view.evaluate("document.querySelector('.say').value")).toBe("");
      const st = () =>
        h.view.evaluate<string[]>(
          "[...document.querySelectorAll('.notes .st')].map((n) => n.textContent)",
        );
      expect(await st()).toEqual(["Queued"]);
      // waitNote: woken by the note; an unread one answers at once; none waits out the timeout
      expect(await waiting).toBe(true);
      expect(await o.nextNote(10)).toBe(true);
      expect(o.takeNotes()).toEqual(["use the second account"]);
      expect(o.takeNotes()).toEqual([]);
      expect(await o.nextNote(10)).toBe(false);
      await o.end(page, row);
      await h.idle();
      expect(await st()).toEqual(["Read"]);
    } finally {
      await browser.close();
    }
  });

  it("a scripted person presses Pause and sends a note with no OS input; nothing drawn says why", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      expect(await o.person({ pause: true })).toMatchObject({ done: false });
      const got: Steer[] = [];
      o.onSteer((s) => got.push(s));
      await o.set(page, { goal: "save the form" });
      await h.idle();
      await settled(h.view);
      expect(await o.person({ pause: true })).toEqual({ done: true });
      expect(got).toEqual([{ pause: true }]);
      await o.held(page, { since: Date.now(), arming: false });
      await h.idle();
      expect(await o.person({ note: "go on" })).toEqual({ done: true });
      expect(got.at(-1)).toEqual({ note: "go on" });
      expect(o.takeNotes()).toEqual(["go on"]);
      // never asked for the keyboard: the person's own focus stays where it was
      expect(h.posts.some((m) => m.key === true)).toBe(false);
      // the island (films): Resume on its small Pause, then a note through its pill
      const hi = await webHost(browser);
      const i = overlayFor(true, { host: hi.factory, geometry: geo() });
      const isl: Steer[] = [];
      i.onSteer((s) => isl.push(s));
      await i.flash(page, { text: "Save" }, "click: Post");
      await hi.idle();
      await settled(hi.view);
      expect(await i.person({ pause: true })).toEqual({ done: true });
      expect(await i.person({ note: "shorter" })).toEqual({ done: true });
      expect(isl).toEqual([{ pause: true }, { note: "shorter" }]);
    } finally {
      await browser.close();
    }
  });

  it("the look button switches panel and terminal; a failed row has no mark in the panel", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "save the form" });
      await o.end(page, { ...row, ok: false, note: "not visible" });
      await h.idle();
      const look = () => h.view.evaluate<string>("ui.tuiEl.parentNode.className");
      const mark = () =>
        h.view.evaluate<string>("getComputedStyle(ui.tuiEl.querySelector('.row .mk')).display");
      expect(await look()).toMatch(/^wrap panel (light|dark)$/);
      expect(await mark()).toBe("none");
      const b = await btnAt(h.view, "look");
      await h.view.mouse.click(b.x, b.y);
      expect(await look()).toBe("wrap term");
      expect(await mark()).not.toBe("none");
      // A redraw keeps it.
      await o.end(page, row);
      await h.idle();
      expect(await look()).toBe("wrap term");
    } finally {
      await browser.close();
    }
  });

  it("the island: top left by default, the act and the step before, a click opens it", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { host: h.factory, geometry: geo() });
      await o.set(page, { goal: "post the update", thought: "the composer is open" });
      await o.end(page, { ...row, cmd: "click", what: "Compose" });
      await o.flash(page, { text: "Save" }, "type: the post text");
      await h.idle();
      await settled(h.view);
      const at = () =>
        h.view.evaluate<{ cls: string; l1: string; l2: string; more: string; r: number[] }>(
          "(() => { const i = document.querySelector('.isl'), r = i.getBoundingClientRect(); return { cls: i.parentNode.className, l1: i.querySelector('.l1').textContent, l2: i.querySelector('.l2').textContent, more: getComputedStyle(i.querySelector('.more')).display, r: [r.x, r.y, r.width, r.height] }; })()",
        );
      const a = await at();
      expect(a.cls).toBe("wrap island dark");
      expect(a.l1).toBe("Typethe post text");
      expect(a.l2).toBe("Click Compose");
      expect(a.more).toBe("none");
      // top left, 12px in and 8px down; the host's rect is the pill's
      expect(a.r[0]).toBe(12);
      expect(a.r[1]).toBe(8);
      const last = h.rects.at(-1) as number[];
      expect(last.map(Math.round)).toEqual(a.r.map(Math.round));
      // the panel's parts are not drawn
      expect(
        await h.view.evaluate("getComputedStyle(document.querySelector('.tui')).display"),
      ).toBe("none");
      // a click on the pill drops the one-line note row, not the card
      await h.view.mouse.click(a.r[0] + 60, a.r[1] + a.r[3] / 2 - 4);
      await settled(h.view);
      const reply = () =>
        h.view.evaluate<{ shown: string; focused: boolean }>(
          "(() => ({ shown: getComputedStyle(document.querySelector('.isl .reply')).display, focused: document.activeElement === document.querySelector('.isl .reply .say') }))()",
        );
      expect(await reply()).toEqual({ shown: "grid", focused: true });
      const r1 = await at();
      expect(r1.more).toBe("none");
      expect(r1.r[3]).toBeGreaterThan(a.r[3]);
      // Enter sends the note, folds the row; the pill says it is queued
      await h.view.keyboard.type("make it shorter");
      await h.view.keyboard.press("Enter");
      await settled(h.view);
      expect(h.posts.some((m) => m.note === "make it shorter")).toBe(true);
      expect((await reply()).shown).toBe("none");
      expect((await at()).l2).toBe("Queuedmake it shorter");
      // the pill's chevron: one click opens the card with goal, thought, rows and the note box
      await h.view.evaluate("document.querySelector('.isl .top [data-a=card]').click()");
      await settled(h.view);
      const b = await at();
      expect(b.more).not.toBe("none");
      expect(b.r[3]).toBeGreaterThan(a.r[3]);
      expect(
        await h.view.evaluate(
          "[...document.querySelectorAll('.isl .goal, .isl .thought, .isl .list, .isl .say')].map((e) => e.textContent || e.placeholder)",
        ),
      ).toEqual([
        "post the update",
        "the composer is open",
        "clickCompose12 ms",
        "Tell the agent…",
      ]);
      expect((h.posts.at(-1)?.prefs as { open?: boolean } | undefined)?.open).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it("the island: a changed act crosses over, Pause works small, an ask and the director open it", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { host: h.factory, geometry: geo() });
      const steers: Steer[] = [];
      o.onSteer((x) => steers.push(x));
      await o.flash(page, { text: "Save" }, "click: Compose");
      await h.idle();
      await settled(h.view);
      await o.flash(page, { text: "Save" }, "click: Post");
      await h.idle();
      // the old words leave while the new ones come: both in the slot for a moment
      expect(await h.view.evaluate("document.querySelector('.isl .l1').childElementCount")).toBe(2);
      await settled(h.view);
      expect(await h.view.evaluate("document.querySelector('.isl .l1').textContent")).toBe(
        "ClickPost",
      );
      // Pause from the small island
      const p = await h.view.evaluate<{ x: number; y: number }>(
        "(() => { const r = document.querySelector('.isl .top .btn').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()",
      );
      await h.view.mouse.click(p.x, p.y);
      await expect.poll(() => steers).toEqual([{ pause: true }]);
      const open = () =>
        h.view.evaluate("getComputedStyle(document.querySelector('.isl .more')).display");
      expect(await open()).toBe("none");
      // an ask opens it
      const asked = o.ask(page, "Keep this sign-in?");
      await h.idle();
      expect(await open()).not.toBe("none");
      expect(await h.view.evaluate("document.querySelector('.isl .ask .q').textContent")).toBe(
        "Keep this sign-in?",
      );
      await h.view.evaluate("document.querySelector('.isl .ask .go.yes').click()");
      expect(await asked).toBe(true);
      // the director closes and opens it; one ask acts once
      await o.set(page, { open: false });
      await h.idle();
      await settled(h.view);
      expect(await open()).toBe("none");
      await o.set(page, { goal: "redrawn" });
      await h.idle();
      expect(await open()).toBe("none");
      await o.set(page, { open: true });
      await h.idle();
      expect(await open()).not.toBe("none");
    } finally {
      await browser.close();
    }
  });

  it("the island: a drag snaps it to the nearest corner and keeps the pick; a press stays a click", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const kept: string[] = [];
      const o = overlayFor(true, {
        host: h.factory,
        geometry: geo(),
        islandCorner: { read: () => "top-right", write: (c) => void kept.push(c) },
      });
      await o.set(page, { goal: "post the update", thought: "the composer is open" });
      await h.idle();
      await settled(h.view);
      const rect = () =>
        h.view.evaluate<{ r: number[]; vw: number; vh: number; reply: string }>(
          "(() => { const r = document.querySelector('.isl').getBoundingClientRect(); return { r: [r.x, r.y, r.width, r.height], vw: innerWidth, vh: innerHeight, reply: getComputedStyle(document.querySelector('.isl .reply')).display }; })()",
        );
      // the kept corner places it
      const a = await rect();
      expect(Math.round(a.r[0] + a.r[2])).toBe(a.vw - 12);
      expect(a.r[1]).toBe(8);
      // drag it to the lower left
      const sx = a.r[0] + 40,
        sy = a.r[1] + a.r[3] / 2;
      await h.view.mouse.move(sx, sy);
      await h.view.mouse.down();
      await h.view.mouse.move(sx - 200, sy + 100, { steps: 4 });
      await h.view.mouse.move(60, a.vh - 40, { steps: 6 });
      await h.view.mouse.up();
      await settled(h.view);
      const b = await rect();
      expect(b.r[0]).toBe(12);
      expect(Math.round(b.r[1] + b.r[3])).toBe(b.vh - 12);
      // the drag opened nothing; the host's rect follows; the pick is kept
      expect(b.reply).toBe("none");
      expect((h.rects.at(-1) as number[]).map(Math.round)).toEqual(b.r.map(Math.round));
      expect(kept).toEqual(["bottom-left"]);
    } finally {
      await browser.close();
    }
  });

  it("the look button cycles panel, terminal, island", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "save the form" });
      await h.idle();
      const cls = () => h.view.evaluate<string>("document.querySelector('.wrap').className");
      await h.view.evaluate("document.querySelector('.tui [data-a=look]').click()");
      expect(await cls()).toBe("wrap term");
      await h.view.evaluate("document.querySelector('.tui [data-a=look]').click()");
      expect(await cls()).toBe("wrap island dark");
      await h.view.evaluate("document.querySelector('.isl .top [data-a=card]').click()");
      await h.view.evaluate("document.querySelector('.isl .foot [data-a=look]').click()");
      expect(await cls()).toMatch(/^wrap panel (light|dark)$/);
      // the note box is back in the panel
      expect(await h.view.evaluate("!!document.querySelector('.tui .say')")).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it("the bar drags the panel anywhere and any corner sizes it", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "save the form" });
      await o.end(page, { ...row, note: "→ a.com/next" });
      await h.idle();
      const v = h.view;
      const before = await panelBox(v);
      expect(before.width).toBe(460);
      await v.mouse.move(before.left + 150, before.top + 8);
      await v.mouse.down();
      await v.mouse.move(600, 100, { steps: 5 });
      await v.mouse.up();
      const moved = await panelBox(v);
      expect([moved.left, moved.top]).toEqual([450, 92]);
      // Dropped: the host learns the new rect.
      expect(h.rects.at(-1)?.slice(0, 2)).toEqual([450, 92]);
      await v.mouse.move(moved.right - 4, moved.bottom - 4);
      await v.mouse.down();
      await v.mouse.move(moved.right + 46, moved.bottom + 196, { steps: 5 });
      await v.mouse.up();
      const sized = await panelBox(v);
      expect(Math.round(sized.width)).toBe(Math.round(moved.width + 50));
      expect(Math.round(sized.height)).toBe(Math.round(moved.height + 200));
      // The top left corner: that edge moves, the bottom right stays.
      await v.mouse.move(sized.left + 3, sized.top + 3);
      await v.mouse.down();
      await v.mouse.move(sized.left + 203, sized.top + 53, { steps: 5 });
      await v.mouse.up();
      const pulled = await panelBox(v);
      expect([pulled.right, pulled.bottom].map(Math.round)).toEqual(
        [sized.right, sized.bottom].map(Math.round),
      );
      // Narrow: smaller type, and the clock column goes.
      const font = () =>
        v.evaluate(`parseFloat(getComputedStyle(ui.tuiEl.querySelector('.body')).fontSize)`);
      const wide = await font();
      await v.mouse.move(pulled.left + 3, pulled.top + 3);
      await v.mouse.down();
      await v.mouse.move(pulled.right - 200, pulled.top + 3, { steps: 5 });
      await v.mouse.up();
      expect(Math.round((await panelBox(v)).width)).toBe(220);
      expect(await font()).toBeLessThan(wide);
      expect(await v.evaluate(`getComputedStyle(ui.tuiEl.querySelector('.row .at')).display`)).toBe(
        "none",
      );
      // A redraw keeps the place and the size.
      const last = await panelBox(v);
      await o.end(page, row);
      await h.idle();
      expect(await panelBox(v)).toEqual(last);
    } finally {
      await browser.close();
    }
  });

  it("the boxes button turns the boxes off, and off they are not looked up", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      await page.setContent(PAGE);
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      const refs = [{ n: 1, hints: { role: "button", name: "Save" } }] as const;
      expect(await o.set(page, { goal: "x", refs: [...refs] })).toEqual({ drawn: true, boxes: 1 });
      await h.idle();
      const marks = await btnAt(h.view, "marks");
      await h.view.mouse.click(marks.x, marks.y);
      expect(await h.view.evaluate("ui.marks")).toBe(false);
      // Off: no count, no box, no flash. The click reaches the overlay async: poll.
      await expect.poll(() => o.set(page, { refs: [...refs] })).toEqual({ drawn: true });
      await o.flash(page, { role: "button", name: "Save" }, "click: save");
      await h.idle();
      expect(await h.view.evaluate("ui.s.target")).toBeNull();
      const again = await btnAt(h.view, "marks");
      await h.view.mouse.click(again.x, again.y);
      await expect.poll(() => o.set(page, { refs: [...refs] })).toEqual({ drawn: true, boxes: 1 });
    } finally {
      await browser.close();
    }
  });

  it("the theme and trace buttons flip and stay through redraws", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "x" });
      await o.end(page, row);
      await h.idle();
      const theme = () => h.view.evaluate<string>("ui.tuiEl.parentNode.className");
      const was = await theme();
      const t = await btnAt(h.view, "theme");
      await h.view.mouse.click(t.x, t.y);
      expect(await theme()).not.toBe(was);
      const tr = await btnAt(h.view, "trace");
      await h.view.mouse.click(tr.x, tr.y);
      expect(
        await h.view.evaluate("getComputedStyle(ui.tuiEl.querySelector('.rows')).display"),
      ).toBe("none");
      await o.end(page, row);
      await h.idle();
      expect(await theme()).not.toBe(was);
      expect(await h.view.evaluate("ui.trace")).toBe(false);
      // Folded, the trace button sits in the corner grip's square: the press is the button's.
      const back = await btnAt(h.view, "trace");
      await h.view.mouse.click(back.x, back.y);
      expect(await h.view.evaluate("ui.trace")).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it("a marks shot's boxes stay drawn in its colours; the boxes button hides and shows them", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.marked(page, [{ n: 1, box: { x: 20, y: 40, w: 60, h: 20 } }]);
      await h.idle();
      expect(await h.view.evaluate("document.querySelectorAll('.box').length")).toBe(1);
      const marks = await btnAt(h.view, "marks");
      await h.view.mouse.click(marks.x, marks.y);
      expect(await h.view.evaluate("document.querySelectorAll('.box').length")).toBe(0);
      // Kept while off: on again, they come back with no new shot.
      expect(await h.view.evaluate("ui.s.boxes.length")).toBe(1);
      // An act changes the page: its marks go.
      await o.after(page);
      await h.idle();
      expect(await h.view.evaluate("ui.s.boxes.length")).toBe(0);
    } finally {
      await browser.close();
    }
  });

  it("a late viewer gets every row; an ask says Waiting for you; a long one scrolls, Approve below it", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "post" });
      for (let i = 0; i < 3; i++) await o.end(page, { ...row, what: `r${i}` });
      await h.idle();
      const rows = "ui.tuiEl?.querySelector('.rows')?.childElementCount ?? 0";
      expect(await h.view.evaluate(rows)).toBe(3);
      // a fresh panel page knows nothing; `reloaded` sends it every row, not only new ones
      await h.view.reload();
      expect(await h.view.evaluate(rows)).toBe(0);
      h.emit({ t: "reloaded" });
      await expect.poll(() => h.idle().then(() => h.view.evaluate(rows))).toBe(3);
      const draft = `Post to X:\n${"A long post line that goes on. ".repeat(120)}`;
      const answer = o.ask(page, draft, { yes: "Approve", no: "Reject", whole: true, ms: 20_000 });
      const q = "ui.tuiEl.querySelector('.ask .q')";
      await expect.poll(() => h.view.evaluate(`${q}?.textContent`)).toBe(draft);
      expect(await h.view.evaluate("ui.tuiEl.querySelector('.live').textContent")).toBe(
        "Waiting for you",
      );
      const box = (await h.view.evaluate(
        `(() => { const t = ${q}; const y = ui.tuiEl.querySelector('.ask .go.yes').getBoundingClientRect(); return { cls: t.className, over: t.scrollHeight > t.clientHeight, below: y.top >= t.getBoundingClientRect().bottom, seen: y.bottom <= innerHeight }; })()`,
      )) as { cls: string; over: boolean; below: boolean; seen: boolean };
      expect(box).toEqual({ cls: "q long more", over: true, below: true, seen: true });
      // scrolled to the end: the fade goes
      await h.view.evaluate(`${q}.scrollTop = 1e6`);
      await expect.poll(() => h.view.evaluate(`${q}.className`)).toBe("q long");
      await settled(h.view);
      const k = await btnAt(h.view, "yes");
      await h.view.mouse.click(k.x, k.y);
      expect(await answer).toBe(true);
      // a short ask keeps its buttons on its line
      void o.ask(page, "Keep this sign-in?", { ms: 20_000 });
      await expect.poll(() => h.view.evaluate(`${q}?.className`)).toBe("q");
    } finally {
      await browser.close();
    }
  });

  it("the trace scrolls and keeps its place as rows come; each draw sends only new rows", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "read" });
      for (let i = 0; i < 40; i++) await o.end(page, { ...row, what: `r${i}` });
      await h.idle();
      const v = h.view;
      const rows = "ui.tuiEl.querySelector('.rows')";
      const r = (await v.evaluate(`${rows}.getBoundingClientRect().toJSON()`)) as DOMRect;
      await v.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      await v.mouse.wheel(0, 120);
      await v.waitForFunction(`${rows}.scrollTop > 0`);
      const was = await v.evaluate<number>(`${rows}.scrollTop`);
      const first = () =>
        v.evaluate(
          `[...${rows}.children].find((e) => e.getBoundingClientRect().top >= ${rows}.getBoundingClientRect().top).textContent`,
        );
      const seenRow = await first();
      await o.end(page, { ...row, what: "new" });
      await h.idle();
      expect(await v.evaluate<number>(`${rows}.scrollTop`)).toBeGreaterThan(was);
      expect(await first()).toBe(seenRow);
      expect(await v.evaluate(`${rows}.childElementCount`)).toBe(41);
      const last = h.sent.filter((m) => m.t === "js").at(-1)?.js as string;
      expect(last.match(/"what":"/g)?.length).toBe(1);
      // A new document keeps the trace.
      await page.setContent(PAGE);
      await o.after(page);
      await h.idle();
      expect(await v.evaluate(`${rows}.childElementCount`)).toBe(41);
      expect(await v.evaluate(`${rows}.firstChild.textContent`)).toContain("new");
    } finally {
      await browser.close();
    }
  });

  it("toggles off and on for the session, and keeps its trace", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "save the form" });
      await o.end(page, row);
      await o.toggle(page, false);
      expect(h.sent.at(-1)).toEqual({ t: "hide" });
      // Off, the session's commands draw nothing.
      const n = h.sent.length;
      await o.end(page, { ...row, what: "x" });
      expect(h.sent.length).toBe(n);
      expect(await o.toggle(page, true)).toEqual({ drawn: true });
      expect(h.sent.some((m) => m.t === "show")).toBe(true);
      await h.idle();
      expect(await h.view.evaluate("ui.s.count")).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it("off with the tray: a hidden host; its menu bar item pauses and shows the overlay", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(false, {
        prefs: { look: "panel" },
        host: h.factory,
        geometry: geo(),
        tray: true,
      });
      const got: Steer[] = [];
      o.onSteer((s) => got.push(s));
      expect(await o.set(page, { goal: "save the form" })).toEqual({ drawn: false });
      await expect.poll(() => h.made).toBe(1);
      await expect
        .poll(() => h.sent.find((m) => m.t === "tray"))
        .toEqual({ t: "tray", held: false, shown: false });
      // hidden: no place, no draw
      expect(h.sent.some((m) => m.t === "hide")).toBe(true);
      expect(h.sent.some((m) => m.t === "target" || m.t === "js")).toBe(false);
      h.emit({ t: "js", pause: true });
      expect(got).toEqual([{ pause: true }]);
      await o.held(page, { since: Date.now(), arming: false });
      expect(h.sent.at(-1)).toEqual({ t: "tray", held: true, shown: false });
      // Show overlay from the menu
      h.emit({ t: "overlay", on: true });
      await expect.poll(() => o.enabled).toBe(true);
      expect(h.sent).toContainEqual({ t: "tray", held: true, shown: true });
      expect(h.sent).toContainEqual({ t: "show" });
      await expect.poll(() => h.sent.some((m) => m.t === "js")).toBe(true);
      expect(h.made).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it("off, no window is made; no host for the platform, set says why", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const off = overlayFor(false, { host: h.factory });
      expect(await off.set(page, { goal: "x" })).toEqual({ drawn: false });
      await off.flash(page, { role: "button", name: "Save" }, "click");
      expect(h.made).toBe(0);
      const none = overlayFor(true, {
        prefs: { look: "panel" },
        host: async (why) => {
          why("the overlay has no window host for freebsd");
          return null;
        },
      });
      expect(await none.set(page, { goal: "x" })).toEqual({
        drawn: false,
        why: "the overlay has no window host for freebsd",
      });
    } finally {
      await browser.close();
    }
  });

  it("a host still starting: off keeps it hidden, a closed context ends it", async () => {
    const browser = await chromium.launch();
    // a host that is ready only when told
    const slow = (h: Awaited<ReturnType<typeof webHost>>) => {
      let go = () => {};
      const started = new Promise<void>((r) => {
        go = r;
      });
      return {
        go: () => go(),
        factory: async (why: (r: string) => void) => {
          await started;
          return h.factory(why);
        },
      };
    };
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const a = slow(h);
      const o = overlayFor(true, { prefs: { look: "panel" }, host: a.factory, geometry: geo() });
      const drawing = o.set(page, { goal: "x" });
      await o.toggle(page, false);
      a.go();
      await drawing;
      const at = (t: string) => h.sent.findIndex((m) => m.t === t);
      expect(at("hide")).toBeGreaterThanOrEqual(0);
      expect(at("hide")).toBeLessThan(at("target"));

      const h2 = await webHost(browser);
      const ctx = await browser.newContext();
      const b = slow(h2);
      const o2 = overlayFor(true, { prefs: { look: "panel" }, host: b.factory, geometry: geo() });
      const drawing2 = o2.set(await ctx.newPage(), { goal: "x" });
      await ctx.close();
      b.go();
      expect(await drawing2).toEqual({ drawn: false });
      expect(h2.closed).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it("a host that never finds Chrome's window says why; a later find clears it", async () => {
    const browser = await chromium.launch();
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
      await o.set(page, { goal: "x" });
      h.emit({ t: "found" });
      await wait(3_200);
      expect(o.why).toBeNull();
      // the window went; the new target is never found (Wayland)
      h.emit({ t: "lost" });
      await wait(3_200);
      expect(h.sent.filter((m) => m.t === "target")).toHaveLength(2);
      expect(o.why).toMatch(/cannot find Chrome's window/);
      h.emit({ t: "found" });
      expect(o.why).toBeNull();
    } finally {
      await browser.close();
    }
  }, 15_000);

  it("a window moved before the host's match gets fresh bounds on the next draw; found, they stop", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      let x = 0;
      const geometry = async () => ({ ...FAKE_GEO, bounds: { ...FAKE_GEO.bounds, x } });
      const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry });
      await o.set(page, { goal: "x" });
      x = 700;
      await o.set(page, { goal: "y" });
      const targets = () => h.sent.filter((m) => m.t === "target");
      expect(targets().map((m) => m.x)).toEqual([0, 700]);
      h.emit({ t: "found" });
      await o.set(page, { goal: "z" });
      expect(targets()).toHaveLength(2);
    } finally {
      await browser.close();
    }
  });

  it("the page's context closing ends the window", async () => {
    const browser = await chromium.launch();
    const h = await webHost(browser);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const o = overlayFor(true, { prefs: { look: "panel" }, host: h.factory, geometry: geo() });
    await o.set(page, { goal: "x" });
    await ctx.close();
    expect(h.closed).toBe(true);
    await browser.close();
  });

  it("a row's note says where the page went and what changed, never a value", () => {
    const r = traceRow(
      { cmd: "click", hints: { role: "button", name: "Go" } } as Command,
      null,
      9,
      {
        from: "https://a.com/x",
        to: "https://a.com/next?token=t",
        answer: { changed: { added: ["a", "b"], gone: 3, more: 1 } },
      },
    );
    expect(r.note).toBe("→ a.com/next · +3 −3 controls");
    const read = traceRow({ cmd: "read", hints: { css: "p" } } as Command, null, 1, {
      from: "u",
      to: "u",
      answer: { as: "text", text: "secret words" },
    });
    expect(read.note).toBe("12 chars read");
    expect(JSON.stringify(read)).not.toContain("secret");
    expect(traceRow({ cmd: "click", hints: {} } as Command, new Error("gone\nstack"), 1).note).toBe(
      "gone",
    );
  });

  it("a row's note counts the new answer fields, never their values", () => {
    const note = (cmd: string, answer: unknown) =>
      traceRow({ cmd, hints: {} } as unknown as Command, null, 1, { from: "u", to: "u", answer })
        .note;
    expect(
      note("click", {
        changed: { added: [], gone: 0, changed: ['textbox "Email": [empty] -> [filled]'] },
        pageErrors: ["TypeError: x"],
      }),
    ).toBe("1 state change · 1 page error");
    expect(note("text", { article: false, text: "abc" })).toBe("not an article · 3 chars read");
    expect(note("network", { calls: [{}, {}] })).toBe("2 call groups");
    const body = note("network", { id: 3, body: '{"token":"s3cret"}' });
    expect(body).toBe("1 call, body hidden");
    expect(note("proof", { flags: ["390: scrolls sideways"] })).toBe("1 flag");
    expect(note("errors", { errors: [], total: 4 })).toBe("4 page errors");
  });

  const JS = "const rows = [...document.querySelectorAll('li')];\nreturn rows.length";
  const codeRow = (n: Partial<{ goal: string; js: string }> = {}, failed: Error | null = null) =>
    traceRow({ cmd: "code_eval", js: JS, ...n } as Command, failed, 40, {
      from: "u",
      to: "u",
      answer: { result: { count: 3 } },
    });

  it("a row that ran code carries it with its answer; secrets masked, a long one cut and said", () => {
    const r = codeRow({ goal: "Count the rows" });
    expect(r.what).toBe("Count the rows");
    expect(r.script).toEqual({ title: "Count the rows", text: JS, out: '{"count":3}' });
    // no goal: its first line is the row's words
    expect(codeRow().what).toBe("const rows = [...document.querySelectorAll('li')];");
    expect(codeRow({}, new Error("rows is not defined")).script?.out).toBe("rows is not defined");
    const key = `sk-ant-api03-${"a1B2".repeat(12)}`;
    expect(
      JSON.stringify(codeRow({ js: `fetch('/x', { headers: { k: '${key}' } })` })),
    ).not.toContain(key);
    expect(codeRow({ js: "x;".repeat(10_000) }).script?.text).toMatch(/… 8,000 more characters$/);
    expect(scriptOf({ cmd: "click", hints: {} } as Command)).toBeNull();
    expect(traceRow({ cmd: "click", hints: {} } as Command, null, 1).script).toBeUndefined();
  });

  it("a click on a code row opens its code beside the panel, in each look; Esc, a click elsewhere and the row close it", async () => {
    const browser = await chromium.launch();
    try {
      for (const look of ["island", "panel", "term"] as const) {
        const h = await webHost(browser);
        const page = await browser.newPage();
        const o = overlayFor(true, {
          prefs: { look, open: true },
          host: h.factory,
          geometry: geo(),
        });
        await o.set(page, { goal: "count" });
        await o.end(page, codeRow({ goal: "Count the rows" }));
        await o.end(page, row);
        await h.idle();
        await settled(h.view);
        const at = await h.view.evaluate<{ x: number; y: number }>(
          "(() => { const r = [...document.querySelectorAll('[data-a=code]')].find((e) => e.offsetParent).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()",
        );
        const press = () => h.view.mouse.click(at.x, at.y);
        const open = () => h.view.evaluate<boolean>("!!ui.scr");
        await press();
        await settled(h.view);
        expect(await open(), look).toBe(true);
        expect(await h.view.evaluate("ui.scr.querySelector('.src').textContent")).toBe(JS);
        expect(await h.view.evaluate("ui.scr.querySelector('.out').textContent")).toBe(
          '{"count":3}',
        );
        // the host hears its box: inside the window, clear of the panel
        const [x, y, w, t] = (h.posts.at(-1) as { pop: [number, number, number, number] }).pop;
        const p = h.rects.at(-1) as [number, number, number, number];
        expect(x >= 0 && y >= 0 && x + w <= 1000 && y + t <= 700, look).toBe(true);
        expect(x >= p[0] + p[2] || x + w <= p[0] || y >= p[1] + p[3] || y + t <= p[1], look).toBe(
          true,
        );
        // opening it leaves the keyboard with the page; a press inside takes it
        expect(h.posts.some((m) => m.key === true)).toBe(false);
        // a size post can land after the key's
        let n = h.posts.length;
        await h.view.mouse.click(x + w / 2, y + 50);
        await expect.poll(() => h.posts.slice(n).some((m) => m.key === true)).toBe(true);
        expect(await open()).toBe(true);
        n = h.posts.length;
        await h.view.keyboard.press("Escape");
        expect(await open()).toBe(false);
        await expect
          .poll(() => h.posts.slice(n).some((m) => m.key === false && m.pop === null))
          .toBe(true);
        await settled(h.view);
        // the host's word that the page was pressed
        await press();
        expect(await open()).toBe(true);
        await h.view.evaluate("ui.away()");
        expect(await open()).toBe(false);
        await settled(h.view);
        await press();
        await press();
        expect(await open()).toBe(false);
        await h.view.close();
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });

  it("the code running now opens too, and gets its answer in place when it ends", async () => {
    const browser = await chromium.launch();
    try {
      const h = await webHost(browser);
      const page = await browser.newPage();
      const o = overlayFor(true, { host: h.factory, geometry: geo() });
      await o.set(page, { goal: "count" });
      const cmd = { cmd: "code_eval", js: JS, goal: "Count the rows" } as Command;
      await o.begin(page, "code_eval", scriptOf(cmd));
      await h.idle();
      await settled(h.view);
      expect(await h.view.evaluate("document.querySelector('.isl .l1').textContent")).toBe(
        "code_evalCount the rows",
      );
      await h.view.evaluate("document.querySelector('.isl .l1 [data-a=code]').click()");
      const out = () => h.view.evaluate("ui.scr && ui.scr.querySelector('.out').textContent");
      expect(await out()).toBe("Running");
      // a step inside it: its own words by the cursor, then the line is the code's again
      const line = () =>
        h.view.evaluate("document.querySelector('.isl .l1').lastElementChild.textContent");
      await o.begin(page, "click");
      await o.flash(page, { text: "Save" }, "click: Save");
      await h.idle();
      expect(await line()).toBe("ClickSave");
      expect(await h.view.evaluate("ui.bubFor")).toBe("click: Save");
      await o.end(page, codeRow({ goal: "Other", js: "1" }));
      await h.idle();
      expect(await line()).toBe("code_evalCount the rows");
      expect(await out()).toBe("Running");
      await o.end(page, codeRow({ goal: "Count the rows" }));
      await h.idle();
      expect(await out()).toBe('{"count":3}');
    } finally {
      await browser.close();
    }
  });

  it("a trace row names the aim, never a typed value or a query", () => {
    const fill = traceRow(
      { cmd: "fill", hints: { role: "textbox", name: "Email" }, value: "me@x.com" } as Command,
      null,
      41.6,
    );
    expect(fill).toMatchObject({ cmd: "fill", what: 'textbox "Email"', ok: true, ms: 42 });
    expect(JSON.stringify(fill)).not.toContain("me@x.com");
    expect(traceRow({ cmd: "type", text: "secret" } as Command, null, 1).what).toBe("6 chars");
    expect(traceRow({ cmd: "open", url: "https://a.com/p?token=t" } as Command, null, 1).what).toBe(
      "a.com/p",
    );
    const bad = traceRow(
      { cmd: "click", hints: { text: "Go" } } as Command,
      new Error("no such"),
      3,
    );
    expect(bad.ok).toBe(false);
  });

  it("a desktop act's row: its op and one safe detail, typed text by length", () => {
    const os = (act: Record<string, unknown>) =>
      traceRow({ cmd: "os", act } as unknown as Command, null, 1).what;
    expect(os({ op: "snapshot", window: "w-1" })).toBe("snapshot");
    expect(os({ op: "type", ref: "@a", text: "hello there" })).toBe("type 11 chars");
    expect(os({ op: "type", secret: "x.password" })).toBe("type secret");
    expect(os({ op: "key", combo: "cmd+n" })).toBe("key cmd+n");
    expect(os({ op: "launch", app: "Claude" })).toBe("launch Claude");
  });
});
