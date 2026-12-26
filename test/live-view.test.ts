import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { createServer, request, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page, webkit } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { takeShot } from "../src/browser/capture.js";
import { watchDialogs } from "../src/browser/dialogs.js";
import { filmContext, missingNeeds } from "../src/browser/film.js";
import { paceOf } from "../src/browser/human/index.js";
import {
  fitViewport,
  type LiveView,
  type LiveViewOptions,
  liveViewOf,
  startLiveView,
  streamSize,
  watchRun,
} from "../src/browser/live-view.js";
import { isLive } from "../src/browser/session.js";
import { overlayFor } from "../src/explore/overlay.js";
import type { HostEvent, OverlayHost } from "../src/explore/overlay-host.js";
import { writeHistory } from "./history-fixture.js";
import { fakeHub, until } from "./hub-fixture.js";

const SCREEN = { width: 1512, height: 982 };

describe.runIf(process.platform === "darwin")("what shows in the live view", () => {
  const local = { tier: "local" as const, headedView: "live" as const };
  it("takes a headed browser, never a headless one", () => {
    expect(isLive({ ...local, headless: false })).toBe(true);
    expect(isLive({ ...local, headless: true })).toBe(false);
    expect(isLive({ ...local, headless: true, live: true })).toBe(true);
  });
  it("leaves Chrome's window to a film, a placed window and HEADED_VIEW=window", () => {
    expect(isLive({ ...local, headless: false, film: {} as never })).toBe(false);
    expect(isLive({ ...local, headless: false, window: {} as never })).toBe(false);
    expect(isLive({ ...local, headless: false, headedView: "window" })).toBe(false);
    expect(isLive({ tier: "browserbase" as never, headless: false, headedView: "live" })).toBe(
      false,
    );
  });
});

describe("live view sizes", () => {
  it("keeps the viewport inside the screen, less menu bar and Chrome's toolbar", () => {
    expect(fitViewport({ w: 5000, h: 5000 }, SCREEN)).toEqual({ w: 1512, h: 982 - 37 - 87 });
    expect(fitViewport({ w: 10, h: 10 }, SCREEN)).toEqual({ w: 320, h: 240 });
    expect(fitViewport({ w: 1000.4, h: 700.6 }, SCREEN)).toEqual({ w: 1000, h: 701 });
  });
  it("streams CSS px times the scale", () => {
    expect(streamSize({ w: 1000, h: 600 }, 1.2)).toEqual({ maxWidth: 1200, maxHeight: 720 });
  });
});

/** The app, minus the window: records what the session sends, plays its events back. */
function fakeHost() {
  const sent: Array<{ t: string; [k: string]: unknown }> = [];
  const fns: Array<(e: HostEvent) => void> = [];
  let closed = false;
  const host: OverlayHost = {
    pid: 4242,
    send: (o) => void sent.push(o),
    on: (fn) => void fns.push(fn),
    close: () => {
      closed = true;
    },
  };
  return {
    host,
    sent,
    emit: (e: HostEvent) => {
      for (const fn of fns) fn(e);
    },
    closed: () => closed,
  };
}

/** A page wider and taller than the view; marks in page px (fixed ones follow the surface's edges). */
const MARKS =
  "<body style=margin:0><div style='position:relative;width:1546px;height:3000px;background:#fff'><i style='position:absolute;left:1240px;top:0;width:40px;height:40px;background:#f00'></i><i style='position:absolute;left:0;top:760px;width:40px;height:40px;background:#00f'></i></div>";

/** Frames that are not the 1280x800 view of MARKS: red at the top right, blue at the bottom left. */
async function badFrames(browser: Browser, frames: string[]): Promise<string[]> {
  const judge = await browser.newPage();
  try {
    return await judge.evaluate(async (list) => {
      const out: string[] = [];
      for (const [i, b64] of list.entries()) {
        const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bin], { type: "image/jpeg" }));
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const g = c.getContext("2d") as OffscreenCanvasRenderingContext2D;
        g.drawImage(bmp, 0, 0);
        const at = (x: number, y: number) =>
          Array.from(
            g.getImageData(
              Math.round((x / 1280) * bmp.width),
              Math.round((y / 800) * bmp.height),
              1,
              1,
            ).data,
          );
        const [r1 = 0, g1 = 0, b1 = 0] = at(1260, 20);
        const [r2 = 0, g2 = 0, b2 = 0] = at(20, 780);
        const ok =
          Math.abs(bmp.width / bmp.height - 1.6) < 0.02 &&
          r1 > 200 &&
          g1 < 60 &&
          b1 < 60 &&
          b2 > 200 &&
          r2 < 60 &&
          g2 < 60;
        if (!ok) out.push(`#${i} ${bmp.width}x${bmp.height}`);
      }
      return out;
    }, frames);
  } finally {
    await judge.close();
  }
}

/** The viewer's socket: JSON in `msgs`, frames counted. */
async function viewer(live: LiveView, origin = `http://127.0.0.1:${live.port}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${live.port}/?k=${live.token}`, { origin });
  const msgs: Array<{ t: string; [k: string]: unknown }> = [];
  let frames = 0;
  const bufs: Buffer[] = [];
  ws.on("message", (d, binary) => {
    if (binary) {
      frames++;
      bufs.push(d as Buffer);
    } else msgs.push(JSON.parse(String(d)));
  });
  await new Promise<void>((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  return {
    ws,
    msgs,
    frames: () => frames,
    bufs,
    send: (m: object) => ws.send(JSON.stringify(m)),
    until: async <T>(fn: () => T | undefined | false | null, ms = 5000): Promise<T> => {
      const end = Date.now() + ms;
      for (;;) {
        const v = fn();
        if (v) return v;
        if (Date.now() > end) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 25));
      }
    },
  };
}

function get(port: number, path: string, host = `127.0.0.1:${port}`) {
  return new Promise<{ status: number; csp: string }>((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { host } }, (res) => {
      res.resume();
      ok({
        status: res.statusCode ?? 0,
        csp: String(res.headers["content-security-policy"] ?? ""),
      });
    });
    req.on("error", fail);
    req.end();
  });
}

const TMUX = "/opt/homebrew/bin/tmux";
/** A private tmux server (`-L`) behind a wrapper script: never the person's sessions. */
function tmuxFixture() {
  const dir = mkdtempSync(join(tmpdir(), "ab-term-"));
  const bin = join(dir, "tmux");
  // its socket in dir: rmSync takes it too
  writeFileSync(bin, `#!/bin/sh\nTMUX_TMPDIR=${dir} exec ${TMUX} -L ab-test "$@"\n`);
  chmodSync(bin, 0o755);
  const run = (...a: string[]) => execFileSync(bin, a, { encoding: "utf8" }).trim();
  return {
    bin,
    run,
    /** Panels attached: pty clients only; the strip's control client (`tmux -C`) is not one. */
    panels: () => {
      try {
        return run("list-clients", "-t", "=t1", "-F", "#{client_control_mode}")
          .split("\n")
          .filter((m) => m === "0").length;
      } catch {
        return 0;
      }
    },
    query: (f: string) => {
      try {
        return run("display-message", "-p", "-t", "=t1:", f);
      } catch {
        return "";
      }
    },
    end() {
      try {
        run("kill-server");
      } catch {
        // gone already
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A panel's `/term` socket: its text output, its close code. */
async function termSock(live: LiveView, origin = `http://127.0.0.1:${live.port}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${live.port}/term?k=${live.token}`, { origin });
  let out = "";
  ws.on("message", (d) => {
    out += String(d);
  });
  const closed = new Promise<number>((ok) => ws.once("close", (code) => ok(code)));
  await new Promise<void>((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  return { ws, out: () => out, closed, send: (m: object) => ws.send(JSON.stringify(m)) };
}

describe("live view session", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let live: LiveView | null = null;
  let app: ReturnType<typeof fakeHost>;

  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser.close();
  });
  afterEach(async () => {
    await live?.close();
    live = null;
    await context?.close();
  });

  async function start(
    onWindow?: (urls: string[]) => Promise<string | null>,
    o: {
      touch?: boolean;
      noCdp?: boolean;
      profileDir?: string;
      readOnly?: boolean;
      browser?: Browser;
      accounts?: LiveViewOptions["accounts"];
      dpr?: number;
    } = {},
  ) {
    context = await (o.browser ?? browser).newContext({
      ...(o.touch ? { hasTouch: true } : {}),
      ...(o.dpr ? { deviceScaleFactor: o.dpr } : {}),
    });
    page = await context.newPage();
    // Firefox and WebKit have no CDP session: same refusal, Chromium's speed
    if (o.noCdp) context.newCDPSession = () => Promise.reject(new Error("no CDP"));
    app = fakeHost();
    live = await startLiveView(context, {
      ...(o.touch ? { touch: true } : {}),
      site: "example",
      scale: 1,
      dpr: o.dpr ?? 1,
      screen: SCREEN,
      main: page,
      host: async () => app.host,
      ...(onWindow ? { onWindow } : {}),
      ...(o.profileDir ? { profileDir: o.profileDir } : {}),
      ...(o.readOnly ? { readOnly: true } : {}),
      ...(o.accounts ? { accounts: o.accounts } : {}),
      // tests never ask Google
      suggest: false,
      log: () => undefined,
    });
    return live;
  }

  it("serves the viewer only with the secret, on its own Host, under a CSP", async () => {
    const lv = await start();
    expect((await get(lv.port, "/")).status).toBe(403);
    expect((await get(lv.port, `/?k=${"0".repeat(64)}`)).status).toBe(403);
    // DNS rebinding: a name that points at us is still refused
    expect((await get(lv.port, `/?k=${lv.token}`, `evil.test:${lv.port}`)).status).toBe(403);
    const ok = await get(lv.port, `/?k=${lv.token}`);
    expect(ok.status).toBe(200);
    expect(ok.csp).toContain(`connect-src 'self' ws://127.0.0.1:${lv.port}`);
    expect(ok.csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(liveViewOf(context)).toBe(lv);
  });

  it("serves the viewer dark by default, or in the look it is given", async () => {
    const page = async (lv: LiveView) =>
      new Promise<string>((ok, fail) => {
        request({ host: "127.0.0.1", port: lv.port, path: `/?k=${lv.token}` }, (res) => {
          let b = "";
          res.on("data", (d) => (b += d));
          res.on("end", () => ok(b));
        })
          .on("error", fail)
          .end();
      });
    expect(await page(await start())).toContain('<html lang="en" data-theme="dark">');
    await live?.close();
    await context.close();
    context = await browser.newContext();
    live = await startLiveView(context, {
      site: "example",
      scale: 1,
      dpr: 1,
      screen: SCREEN,
      main: await context.newPage(),
      theme: "system",
      host: async () => fakeHost().host,
      log: () => undefined,
    });
    expect(await page(live)).toContain('<html lang="en" data-theme="system">');
  });

  it("refuses a socket from another origin", async () => {
    const lv = await start();
    await expect(viewer(lv, "https://evil.test")).rejects.toThrow();
  });

  it("opens the app on the viewer's URL and streams only while the viewer is on screen", async () => {
    const lv = await start();
    await page.setContent("<body style='background:#c00'><h1>hi</h1></body>");
    const v = await viewer(lv);
    const hello = await v.until(() => v.msgs.find((m) => m.t === "hello"));
    expect(hello).toMatchObject({ site: "example", scale: 1, window: false });
    const tabs = await v.until(() => v.msgs.find((m) => m.t === "tabs"));
    expect(tabs.tabs).toEqual([expect.objectContaining({ on: true, main: true })]);
    await v.until(() => app.sent.find((m) => m.t === "open"));
    expect(String(app.sent.find((m) => m.t === "open")?.url)).toBe(
      `http://127.0.0.1:${lv.port}/?k=${lv.token}`,
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(v.frames()).toBe(0);
    app.emit({ t: "visible", on: true });
    await v.until(() => v.frames() > 0);
    v.ws.close();
  });

  it("takes the hub's speed for the run and reports it in its row (WA-1503)", async () => {
    const lv = await start();
    const v = await viewer(lv);
    await v.until(() => app.sent.find((m) => m.t === "state"));
    const pace = () => app.sent.filter((m) => m.t === "state").at(-1)?.pace;
    expect(pace()).toBe(1);
    app.emit({ t: "pace", k: 2 });
    expect(paceOf(page)).toBe(2);
    await v.until(() => (pace() === 2 ? true : undefined));
    app.emit({ t: "pace", k: null });
    expect(paceOf(page)).toBe(1);
    await v.until(() => (pace() === 1 ? true : undefined));
    v.ws.close();
  });

  it("clicks and types into the page from the viewer", async () => {
    const lv = await start();
    await page.setContent(
      "<input id=i style='position:fixed;left:0;top:0;width:300px;height:40px'>",
    );
    const v = await viewer(lv);
    await v.until(() => v.msgs.find((m) => m.t === "tabs"));
    v.send({ t: "mouse", type: "down", x: 20, y: 20, button: "left", clickCount: 1 });
    v.send({ t: "mouse", type: "up", x: 20, y: 20, button: "left", clickCount: 1 });
    v.send({ t: "text", text: "héllo" });
    await expect
      .poll(() => page.evaluate(() => (document.getElementById("i") as HTMLInputElement).value))
      .toBe("héllo");
    v.ws.close();
  });

  it("asks the person about a dialog while they look, and takes their answer", async () => {
    const lv = await start();
    watchDialogs(context);
    const v = await viewer(lv);
    app.emit({ t: "visible", on: true });
    const asked = page.evaluate(() => prompt("Name?", "x"));
    const d = await v.until(() => v.msgs.find((m) => m.t === "dialog"));
    expect(d).toMatchObject({ type: "prompt", message: "Name?", value: "x" });
    v.send({ t: "dialog", id: d.id, accept: true, text: "Ada" });
    expect(await asked).toBe("Ada");
    v.ws.close();
  });

  it("leaves a dialog to the default while nobody looks", async () => {
    await start();
    watchDialogs(context);
    expect(await page.evaluate(() => confirm("Sure?"))).toBe(false);
  });

  it("asks for the person with the toast and takes it back", async () => {
    const lv = await start();
    const v = await viewer(lv);
    await v.until(() => app.sent.find((m) => m.t === "open"));
    lv.person("solve the captcha");
    const toast = await v.until(() => app.sent.find((m) => m.t === "attention"));
    expect(toast.why).toBe("solve the captcha");
    // the hub draws its own text: never page-made html
    expect(toast.html).toBeUndefined();
    await v.until(() => v.msgs.find((m) => m.t === "needs" && m.why === "solve the captcha"));
    lv.person(null);
    await v.until(() => app.sent.find((m) => m.t === "calm"));
    await v.until(() => v.msgs.find((m) => m.t === "needs" && m.why === ""));
    v.ws.close();
  });

  it("moves to a window on ⌘⇧O, and stays when the move is refused", async () => {
    let refuse: string | null = "no profile";
    const got: string[][] = [];
    const lv = await start(async (urls) => {
      got.push(urls);
      return refuse;
    });
    await page.goto("data:text/html,<p>x</p>");
    const v = await viewer(lv);
    await v.until(() => v.msgs.find((m) => m.t === "tabs"));
    v.send({ t: "window" });
    await v.until(() => v.msgs.find((m) => m.t === "note" && m.text === "no profile"));
    expect(lv.moved).toBe(false);
    refuse = null;
    v.send({ t: "window" });
    await v.until(() => lv.moved);
    // only web pages reopen: a data: URL has no place in a plain window
    expect(got.at(-1)).toEqual([]);
    v.ws.close();
  });

  it("keeps the hub row after a move with Bring back, and runs it once", async () => {
    let backs = 0;
    const lv = await start(async () => null);
    lv.onBack(() => {
      backs++;
    });
    await page.goto("data:text/html,<p>x</p>");
    const v = await viewer(lv);
    await v.until(() => v.msgs.find((m) => m.t === "tabs"));
    v.send({ t: "window" });
    await v.until(() => app.sent.find((m) => m.t === "moved" && m.back === true));
    expect(lv.moved).toBe(true);
    expect(lv.movedUrls).toEqual([]);
    app.emit({ t: "back" });
    app.emit({ t: "back" });
    expect(backs).toBe(1);
    v.ws.close();
    // first close: the session goes, the row ("In Chrome") stays
    await lv.close();
    expect(app.closed()).toBe(false);
    await lv.close();
    expect(app.closed()).toBe(true);
  });

  it("keeps one size after a resize: frames, clicks and the overlay at 1:1", async () => {
    const lv = await start();
    await page.setContent(
      "<body style=margin:0><script>window.hits=[];addEventListener('mousedown',e=>hits.push([e.clientX,e.clientY]))</script>",
    );
    const ov = await lv.overlayHost(() => undefined);
    if (!ov) throw new Error("no overlay host");
    const events: HostEvent[] = [];
    ov.on((e) => events.push(e));
    // the real viewer, so its own pointer math runs
    const shell = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    try {
      const v = await shell.newPage();
      await v.goto(`http://127.0.0.1:${lv.port}/?k=${lv.token}`);
      // the cover takes clicks until the first frame
      app.emit({ t: "visible", on: true });
      await v.waitForFunction(() => document.getElementById("cover")?.classList.contains("hide"));
      const stage = () =>
        v.evaluate(() => {
          const b = document.getElementById("c")?.getBoundingClientRect();
          return b ? [b.left, b.top, b.width, b.height] : [0, 0, 0, 0];
        });
      for (const [w, h, x, y] of [
        [1200, 800, 1000, 600],
        [900, 640, 850, 500],
      ] as const) {
        await v.setViewportSize({ width: w, height: h });
        // the viewer lays out on its own ResizeObserver: read the stage inside the poll
        await expect
          .poll(
            async () => {
              const [, , sw, sh] = await stage();
              const [pw, ph] = await page.evaluate(() => [innerWidth, innerHeight]);
              return sw > 0 && sw <= w && sh <= h && pw === sw && ph === sh;
            },
            { timeout: 5_000 },
          )
          .toBe(true);
        const [l, t, sw] = await stage();
        await expect
          .poll(() => v.evaluate(() => document.getElementById("ov")?.style.width), {
            timeout: 5_000,
          })
          .toBe(`${sw}px`);
        await v.mouse.click((l ?? 0) + x, (t ?? 0) + y);
        await expect
          .poll(() => page.evaluate(() => (window as unknown as { hits: number[][] }).hits.at(-1)))
          .toEqual([x, y]);
      }
      expect(events.some((e) => e.t === "moved")).toBe(true);
    } finally {
      await shell.close();
    }
  });

  // WA-1550: a screenshot (device scale, full page) resizes the cast surface for a moment;
  // every capture runs through the page's gate (src/browser/capture.ts)
  it("never sends a frame of another capture's surface: device-scale and full-page shots", async () => {
    const lv = await start(undefined, { dpr: 2 });
    await page.setContent(MARKS);
    const v = await viewer(lv);
    app.emit({ t: "visible", on: true });
    await v.until(() => v.frames() > 0);
    const shot = join(mkdtempSync(join(tmpdir(), "ab-shot-")), "s.png");
    for (let r = 0; r < 3; r++) {
      await takeShot(page, { path: shot });
      await takeShot(page, { fullPage: true });
    }
    // the repaint after the last off-size frame
    await new Promise((r) => setTimeout(r, 1_000));
    const frames = v.bufs.map((b) => b.toString("base64"));
    v.ws.close();
    try {
      expect(frames.length).toBeGreaterThan(0);
      expect(await badFrames(browser, frames)).toEqual([]);
    } finally {
      rmSync(join(shot, ".."), { recursive: true, force: true });
    }
  });

  it("sizes the tab again when its window drifts wider than the view", async () => {
    // full Chrome: the headless shell never widens its surface with the window
    const chrome = await chromium.launch({ channel: "chromium" });
    try {
      const lv = await start(undefined, { browser: chrome });
      // a moving part: cast frames keep coming
      await page.setContent(
        `${MARKS}<style>@keyframes s{to{transform:rotate(1turn)}}</style><b style='position:fixed;left:600px;top:400px;width:9px;height:9px;background:#888;animation:s 1s linear infinite'></b>`,
      );
      const v = await viewer(lv);
      app.emit({ t: "visible", on: true });
      await v.until(() => v.frames() > 0);
      // bounds set after the override: the surface 1546 wide, the page still 1280
      const cdp = await context.newCDPSession(page);
      const { windowId } = await cdp.send("Browser.getWindowForTarget");
      await cdp.send("Browser.setWindowBounds", { windowId, bounds: { width: 1546 } });
      await new Promise((r) => setTimeout(r, 4_500));
      const from = v.bufs.length;
      await new Promise((r) => setTimeout(r, 600));
      const frames = v.bufs.slice(from).map((b) => b.toString("base64"));
      v.ws.close();
      expect(frames.length).toBeGreaterThan(0);
      expect(await badFrames(browser, frames)).toEqual([]);
      expect(await page.evaluate(() => innerWidth)).toBe(1280);
    } finally {
      await live?.close();
      live = null;
      await chrome.close();
    }
  });

  it("fills a view narrower than Chrome's 500 px window: the frame reaches the bottom", async () => {
    // full Chrome: the headless shell never clamps its window, a real run's Chrome does
    const chrome = await chromium.launch({ channel: "chromium" });
    try {
      const lv = await start(undefined, { browser: chrome });
      // a moving part: cast frames keep coming (a static page shows only the first screenshot)
      await page.setContent(
        "<style>@keyframes s{to{transform:rotate(1turn)}}</style><body style=margin:0;background:rgb(0,128,0)><i style='position:fixed;right:9px;top:9px;width:9px;height:9px;background:#fff;animation:s 1s linear infinite'></i>",
      );
      const v = await (
        await browser.newContext({ viewport: { width: 420, height: 600 } })
      ).newPage();
      await v.goto(`http://127.0.0.1:${lv.port}/?k=${lv.token}`);
      app.emit({ t: "visible", on: true });
      await v.waitForFunction(() => document.getElementById("cover")?.classList.contains("hide"));
      await expect
        .poll(
          async () => {
            const sw = await v.evaluate(() => document.getElementById("stage")?.clientWidth ?? 0);
            return (await page.evaluate(() => innerWidth)) === sw && sw < 500;
          },
          { timeout: 5_000 },
        )
        .toBe(true);
      // window bounds after the override widened the cast to 500 px: a short frame, a bare band at the bottom
      const bottom = () =>
        v.evaluate(() => {
          const c = document.getElementById("c") as HTMLCanvasElement;
          const [r = 0, g = 0, , a = 0] =
            c.getContext("2d")?.getImageData(4, c.height - 3, 1, 1).data ?? [];
          return a === 255 && g > 100 && r < 20; // JPEG: near, not exact
        });
      await new Promise((r) => setTimeout(r, 800));
      await expect.poll(bottom, { timeout: 5_000 }).toBe(true);
      await v.context().close();
    } finally {
      await live?.close();
      live = null;
      await chrome.close();
    }
  });

  // WA-1535 (William: never resize or crop a run): a hub pane only scales frames, whatever the hub says
  it("never sizes the page from a hub pane, even an older hub's sizing pane; the frame fits whole", async () => {
    const lv = await start();
    await page.setContent("<body style=margin:0><p>static</p>");
    const was = await page.evaluate(() => [innerWidth, innerHeight]);
    const shell = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const hub = await shell.newPage();
      await hub.setContent(
        `<body style=margin:0><iframe id=p style="position:absolute;left:0;top:0;width:360px;height:500px;border:0" src="http://127.0.0.1:${lv.port}/?k=${lv.token}&embed=1"></iframe>`,
      );
      const pane = await (await hub.$("#p"))?.contentFrame();
      if (!pane) throw new Error("no pane");
      await pane.waitForFunction(() => document.getElementById("strip"));
      app.emit({ t: "visible", on: true });
      await hub.evaluate(() =>
        window.frames[0]?.postMessage(
          { hub: { t: "embed", tile: false, zoom: { w: 480, h: 600 }, bare: true, on: true } },
          "*",
        ),
      );
      await new Promise((r) => setTimeout(r, 800));
      expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual(was);
      // contain: the whole page inside the pane, one scale
      const [sw = 0, sh = 0] = (await pane.evaluate(
        "[stage.clientWidth, stage.clientHeight]",
      )) as number[];
      const z = (await pane.evaluate("zs()")) as number;
      expect(z).toBeCloseTo(Math.min(sw / (was[0] ?? 1), sh / (was[1] ?? 1)), 5);
    } finally {
      await shell.close();
    }
  });

  it("a hub tile that grows before the next frame redraws the last one to fit (12-01)", async () => {
    const lv = await start();
    await page.setContent('<body style="margin:0;background:rgb(200,30,30)">');
    const shell = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const hub = await shell.newPage();
      await hub.setContent(
        `<body style=margin:0><iframe id=p style="position:absolute;left:0;top:0;width:430px;height:300px;border:0" src="http://127.0.0.1:${lv.port}/?k=${lv.token}&embed=1"></iframe>`,
      );
      const pane = await (await hub.$("#p"))?.contentFrame();
      if (!pane) throw new Error("no pane");
      await pane.waitForFunction(() => document.getElementById("strip"));
      await hub.evaluate(() =>
        window.frames[0]?.postMessage(
          { hub: { t: "embed", tile: true, bare: true, on: true } },
          "*",
        ),
      );
      app.emit({ t: "visible", on: true });
      await pane.waitForFunction(() =>
        document.getElementById("cover")?.classList.contains("hide"),
      );
      // the page answers no more (a hung page): no frame after this one
      await pane.evaluate("ws.onmessage = null");
      await hub.evaluate(() => {
        const f = document.getElementById("p") as HTMLIFrameElement;
        f.style.width = "860px";
        f.style.height = "600px";
      });
      await pane.waitForFunction(
        () => (document.getElementById("c") as HTMLCanvasElement).clientWidth >= 860,
      );
      // the fitted page's far corner: the page's red, not the old frame's empty edge
      const px = (await pane.evaluate(
        "(() => { const k = c.width / stage.clientWidth; const x = (ox() + view.w * zs()) * k - 4, y = (oy() + view.h * zs()) * k - 4; return [...g.getImageData(x, y, 1, 1).data]; })()",
      )) as number[];
      expect(px[0]).toBeGreaterThan(150);
      expect(px[1]).toBeLessThan(80);
      expect(px[3]).toBe(255);
    } finally {
      await shell.close();
    }
  });

  it("clicks in a half-size hub tile: the page keeps its size; select, dialog, overlay scale", async () => {
    const lv = await start();
    watchDialogs(context);
    // a real navigation: the page script runs on new documents
    const doc = `<body style=margin:0><script>window.hits=[];addEventListener('mousedown',e=>hits.push([e.clientX,e.clientY]))</script>
      <select id=s style="position:absolute;left:600px;top:400px;width:200px;height:30px"><option>a<option>b<option>c</select>
      <button id=b style="position:absolute;left:100px;top:600px;width:120px;height:40px" onclick="window.said=confirm('Sure?')">go</button>`;
    await page.goto(`data:text/html,${encodeURIComponent(doc)}`);
    const ov = await lv.overlayHost(() => undefined);
    if (!ov) throw new Error("no overlay host");
    ov.send({ t: "html", html: "<div id=panel></div>" });
    // the hub page: a pane half its size, told it is an on-screen tile
    const shell = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const hub = await shell.newPage();
      await hub.setContent(
        `<body style=margin:0><iframe id=p style="position:absolute;left:40px;top:30px;width:640px;height:460px;border:0" src="http://127.0.0.1:${lv.port}/?k=${lv.token}&embed=1"></iframe>`,
      );
      const pane = await (await hub.$("#p"))?.contentFrame();
      if (!pane) throw new Error("no pane");
      await pane.waitForFunction(() => document.getElementById("strip"));
      await hub.evaluate(() =>
        window.frames[0]?.postMessage(
          { hub: { t: "embed", tile: true, bare: true, on: true } },
          "*",
        ),
      );
      app.emit({ t: "visible", on: true });
      await pane.waitForFunction(() =>
        document.getElementById("cover")?.classList.contains("hide"),
      );
      const size = await page.evaluate(() => [innerWidth, innerHeight]);
      expect(size[1]).toBeGreaterThan(660);
      // [zoom, left, top] of the page inside the pane, in hub px
      const place = async () => {
        const [z, x, y] = (await pane.evaluate("[zs(), ox(), oy()]")) as number[];
        const b = await pane.evaluate(() => {
          const r = document.getElementById("c")?.getBoundingClientRect();
          return r ? [r.left, r.top] : [0, 0];
        });
        return { z: z ?? 1, x: 40 + (b[0] ?? 0) + (x ?? 0), y: 30 + (b[1] ?? 0) + (y ?? 0) };
      };
      const at = await place();
      expect(at.z).toBeLessThan(0.6);
      expect(at.z).toBeGreaterThan(0.3);
      // a narrow tile never resizes the page; one bar: the hub's pane header
      expect(
        await pane.evaluate(
          () => getComputedStyle(document.getElementById("strip") as HTMLElement).display,
        ),
      ).toBe("none");
      expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual(size);
      // a click lands on the page point under the pointer
      await hub.mouse.click(at.x + 300 * at.z, at.y + 200 * at.z);
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { hits: number[][] }).hits.at(-1)))
        .toEqual([300, 200]);
      // the overlay draws at the page's size, scaled down
      await expect
        .poll(() => pane.evaluate(() => document.getElementById("ov")?.style.transform))
        .toBe(`scale(${at.z})`);
      // a select opens its menu under the scaled box; a pick sets the page's value
      await hub.mouse.click(at.x + 700 * at.z, at.y + 415 * at.z);
      const menu = await pane.waitForSelector("#menu");
      const mb = await menu.boundingBox();
      if (!mb) throw new Error("no menu box");
      expect(Math.abs(mb.x - (at.x + 600 * at.z))).toBeLessThan(3);
      expect(Math.abs(mb.y - (at.y + 432 * at.z))).toBeLessThan(4);
      await pane.click("#menu .o:nth-child(3)");
      await expect
        .poll(() => page.evaluate(() => (document.getElementById("s") as HTMLSelectElement).value))
        .toBe("c");
      // a dialog opens in the pane and takes the answer
      await hub.mouse.click(at.x + 160 * at.z, at.y + 620 * at.z);
      await pane.waitForSelector("#dlg .btn.p");
      await pane.click("#dlg .btn.p");
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { said?: boolean }).said))
        .toBe(true);
      expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual(size);
    } finally {
      await shell.close();
    }
  });

  it("gives a split pane its own tab; the front pane keeps the session's", async () => {
    const lv = await start();
    const other = await context.newPage();
    await other.goto("data:text/html,<title>two</title>");
    await page.bringToFront();
    const a = await viewer(lv);
    const b = await viewer(lv);
    b.send({ t: "own" });
    type Tabs = { t: string; tabs: Array<{ title: string; on: boolean; main: boolean }> };
    const onOf = (v: Awaited<ReturnType<typeof viewer>>) =>
      (v.msgs.filter((m) => m.t === "tabs").at(-1) as Tabs | undefined)?.tabs.find((x) => x.on);
    await b.until(() => onOf(b)?.title === "two");
    await a.until(() => onOf(a)?.main);
    // each pane steps on its own
    const idOf = (v: Awaited<ReturnType<typeof viewer>>, main: boolean) =>
      (
        v.msgs.filter((m) => m.t === "tabs").at(-1) as unknown as {
          tabs: Array<{ id: number; main: boolean }>;
        }
      ).tabs.find((x) => x.main === main)?.id;
    b.send({ t: "tab", id: idOf(b, true) });
    await b.until(() => onOf(b)?.main);
    a.send({ t: "tab", id: idOf(a, false) });
    await a.until(() => onOf(a)?.title === "two");
    await new Promise((r) => setTimeout(r, 100));
    expect(onOf(b)?.main).toBe(true);
    a.ws.close();
    b.ws.close();
  });

  it("shows a watched run without driving it: no input, no dialogs", async () => {
    const lv = await start(async () => "http://x", { readOnly: true });
    watchDialogs(context);
    await page.goto(
      `data:text/html,${encodeURIComponent("<body style=margin:0><script>window.hits=0;addEventListener('mousedown',()=>hits++)</script>")}`,
    );
    const v = await viewer(lv);
    const hello = await v.until(() => v.msgs.find((m) => m.t === "hello"));
    expect(hello).toMatchObject({ readOnly: true, window: false });
    app.emit({ t: "visible", on: true });
    for (const t of ["down", "up"]) v.send({ t: "mouse", type: t, x: 10, y: 10, button: "left" });
    v.send({ t: "key", type: "down", key: "a", code: "KeyA" });
    v.send({ t: "go", url: "https://example.com" });
    // a dialog keeps the run's own answer: nobody is asked
    expect(await page.evaluate(() => confirm("Sure?"))).toBe(false);
    await new Promise((r) => setTimeout(r, 200));
    expect(v.msgs.some((m) => m.t === "dialog")).toBe(false);
    expect(await page.evaluate(() => (window as unknown as { hits: number }).hits)).toBe(0);
    expect(page.url()).toMatch(/^data:/);
    v.ws.close();
  });

  it("opens a new tab on ⌘T, shows it and puts the caret in the address bar", async () => {
    const lv = await start();
    const shell = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    try {
      const v = await shell.newPage();
      await v.goto(`http://127.0.0.1:${lv.port}/?k=${lv.token}`);
      await v.waitForFunction(() => document.querySelectorAll(".tab").length === 1);
      await v.keyboard.press("Meta+t");
      await v.waitForFunction(() => document.querySelectorAll(".tab").length === 2);
      await expect.poll(() => v.evaluate(() => document.activeElement?.id)).toBe("url");
      expect(
        await v.evaluate(() => (document.getElementById("url") as HTMLInputElement).value),
      ).toBe("");
      expect(
        await v.evaluate(
          () => document.querySelector(".tab.on") === document.querySelectorAll(".tab")[1],
        ),
      ).toBe(true);
    } finally {
      await shell.close();
    }
  });

  it("suggests from history as the person types: inline fill, arrows, esc, ↩", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ab-live-hist-"));
    const lv = await start(undefined, { profileDir: dir });
    const at = `127.0.0.1:${lv.port}`;
    // History is read on the first ask, so the live port can be in it
    writeHistory(dir, [
      { url: `http://${at}/docs`, title: "Local docs", visits: 3 },
      { url: `http://${at}/`, title: "Local root", typed: 2 },
    ]);
    const shell = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    try {
      const v = await shell.newPage();
      await v.goto(`http://${at}/?k=${lv.token}`);
      await v.waitForFunction(() => document.querySelectorAll(".tab").length === 1);
      const field = () =>
        v.evaluate(() => {
          const u = document.getElementById("url") as HTMLInputElement;
          return { value: u.value, from: u.selectionStart, to: u.selectionEnd };
        });
      const rows = () =>
        v.evaluate(() =>
          document.getElementById("sug")?.classList.contains("on")
            ? [...document.querySelectorAll("#sug .st")].map((t) => t.textContent)
            : [],
        );

      await v.click("#url");
      await v.keyboard.type("127");
      // history first, then a search for the typed words (Google itself is off here)
      await expect.poll(rows).toEqual(["Local root", "Local docs", "127"]);
      // the top row's host fills the rest, selected, so the next key replaces it
      expect(await field()).toEqual({ value: at, from: 3, to: at.length });

      // a word of a title; ↓ puts that row in the field, ↩ opens it
      await v.keyboard.press("Backspace");
      await v.keyboard.press("ControlOrMeta+a");
      await v.keyboard.type("docs");
      await expect.poll(rows).toEqual(["Local docs", "docs"]);
      const on = () =>
        v.evaluate(() => document.querySelector("#sug .sr.at .st")?.textContent ?? null);
      await v.keyboard.press("ArrowDown");
      expect([(await field()).value, await on()]).toEqual([`http://${at}/docs`, "Local docs"]);
      await v.keyboard.press("ArrowDown");
      await v.keyboard.press("ArrowDown");
      // past the last row: back to what was typed
      expect([(await field()).value, await on()]).toEqual(["docs", null]);
      await v.keyboard.press("ArrowUp");
      expect(await on()).toBe("docs");
      await v.keyboard.press("ArrowUp");
      await v.keyboard.press("Enter");
      await expect.poll(() => page.url()).toBe(`http://${at}/docs`);
      expect(await rows()).toEqual([]);

      // esc drops the list and the fill; the next one gives the page's URL back
      await v.click("#url");
      await v.keyboard.type("127");
      await expect.poll(rows).toHaveLength(3);
      await v.keyboard.press("Escape");
      expect(await rows()).toEqual([]);
      expect((await field()).value).toBe("127");
      await v.keyboard.press("Escape");
      expect((await field()).value).toBe(`http://${at}/docs`);

      // host:port with no scheme opens over http
      await v.click("#url");
      await v.keyboard.type(`${at}/x`);
      await v.keyboard.press("Enter");
      await expect.poll(() => page.url()).toBe(`http://${at}/x`);
    } finally {
      await shell.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("draws the overlay in the viewer: html first, scripts after it loads", async () => {
    const lv = await start();
    const v = await viewer(lv);
    const ov = await lv.overlayHost(() => undefined);
    if (!ov) throw new Error("no overlay host");
    const events: HostEvent[] = [];
    ov.on((e) => events.push(e));
    ov.send({ t: "html", html: "<div id=panel></div>" });
    ov.send({ t: "js", js: "draw(1)" });
    await v.until(() => v.msgs.find((m) => m.t === "ov-html" && m.html === "<div id=panel></div>"));
    expect(v.msgs.some((m) => m.t === "ov-js")).toBe(false);
    v.send({ t: "overlay-ready" });
    await v.until(() => v.msgs.find((m) => m.t === "ov-js" && m.js === "draw(1)"));
    // a fresh panel page: the overlay draws it whole (a viewer that joined late is blank)
    await v.until(() => events.find((e) => e.t === "reloaded"));
    // the stream is the window: found at once
    ov.send({ t: "target" });
    await v.until(() => events.find((e) => e.t === "found"));
    // ⌃⌥P flips the pause the tray last showed
    ov.send({ t: "tray", held: false, shown: true });
    v.send({ t: "pause" });
    await v.until(() => events.find((e) => e.t === "js" && e.pause === true));
    // the hub's Pause sets it; one that matches the tray sends nothing
    ov.send({ t: "tray", held: true, shown: true });
    const n = events.length;
    lv.pause(true);
    expect(events.length).toBe(n);
    lv.pause(false);
    expect(events.at(-1)).toMatchObject({ t: "js", pause: false });
    // the same from the hub, over the app's host, once the agent let go
    ov.send({ t: "tray", held: false, shown: true });
    app.emit({ t: "pause", held: true });
    expect(events.at(-1)).toMatchObject({ t: "js", pause: true });
    const g = await lv.geometry(page);
    expect(g).toMatchObject({ pid: 4242, bounds: { x: 0, y: 0 } });
    expect(g && "screen" in g).toBe(false);
    v.ws.close();
  });

  it("a code row's script opens in the viewer, takes the pointer, and closes on a press on the page", async () => {
    const lv = await start();
    await page.setContent(
      "<body style=margin:0;height:100vh onmousedown='window.hits=(window.hits??0)+1'>",
    );
    const o = overlayFor(true, {
      prefs: { look: "panel" },
      host: (why) => lv.overlayHost(why),
      geometry: (p) => lv.geometry(p),
    });
    const shell = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    try {
      const v = await shell.newPage();
      await v.goto(`http://127.0.0.1:${lv.port}/?k=${lv.token}`);
      app.emit({ t: "visible", on: true });
      await v.waitForFunction(() => document.getElementById("cover")?.classList.contains("hide"));
      await o.set(page, { goal: "count" });
      await o.end(page, {
        cmd: "code_eval",
        what: "Count the rows",
        ok: true,
        ms: 4,
        note: "",
        detail: [],
        script: { title: "Count the rows", text: "return 1 + 2", out: "3" },
      });
      const ov = v.frameLocator("#ov");
      const boxOf = async (sel: string) => {
        const b = await ov.locator(sel).boundingBox();
        if (!b) throw new Error(`no ${sel}`);
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      const press = async (p: { x: number; y: number }) => {
        await v.mouse.move(p.x - 2, p.y);
        await v.mouse.move(p.x, p.y);
        await v.mouse.click(p.x, p.y);
      };
      const script = ov.locator(".scr");
      await ov.locator(".row[data-a=code]").waitFor();
      await press(await boxOf(".row[data-a=code]"));
      await script.waitFor();
      // a press in it stays in it
      await press(await boxOf(".scr .src"));
      expect(await script.count()).toBe(1);
      expect(await page.evaluate("window.hits ?? 0")).toBe(0);
      const c = await v.locator("#c").boundingBox();
      if (!c) throw new Error("no stage");
      await press({ x: c.x + c.width - 20, y: c.y + 20 });
      await expect.poll(() => script.count()).toBe(0);
      await expect.poll(() => page.evaluate("window.hits ?? 0")).toBe(1);
    } finally {
      await o.remove(page);
      await shell.close();
    }
  });

  it("gives the page the pointer back when the panel's note box lets go", async () => {
    const lv = await start();
    await page.setContent("<body style=margin:0><div style='height:6000px'></div>");
    const ov = await lv.overlayHost(() => undefined);
    if (!ov) throw new Error("no overlay host");
    ov.send({ t: "html", html: "<div id=panel></div>" });
    const shell = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    try {
      const v = await shell.newPage();
      await v.goto(`http://127.0.0.1:${lv.port}/?k=${lv.token}`);
      app.emit({ t: "visible", on: true });
      await v.waitForFunction(() => document.getElementById("cover")?.classList.contains("hide"));
      const panel = async () => {
        const f = await (await v.waitForSelector("#ov", { state: "attached" })).contentFrame();
        if (!f) throw new Error("no panel frame");
        return f;
      };
      // the viewer checks the sender: post from inside the panel's frame
      const say = async (key: boolean) =>
        (await panel()).evaluate(
          (key) => parent.postMessage({ autobrowseOverlay: { key } }, "*"),
          key,
        );
      const pe = () =>
        v.evaluate(() => (document.getElementById("ov") as HTMLElement).style.pointerEvents);
      await v.waitForFunction(() =>
        (document.getElementById("ov") as HTMLIFrameElement).contentDocument?.getElementById(
          "panel",
        ),
      );
      await say(true);
      await expect.poll(pe).toBe("auto");
      await say(false);
      await expect.poll(pe).toBe("none");
      // the wheel reaches the page again
      const b = await v.locator("#c").boundingBox();
      if (!b) throw new Error("no stage");
      await v.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await v.mouse.wheel(0, 400);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    } finally {
      await shell.close();
    }
  });

  it("tells the viewer the agent's state: working, paused, gone", async () => {
    const lv = await start();
    const v = await viewer(lv);
    const ov = await lv.overlayHost(() => undefined);
    if (!ov) throw new Error("no overlay host");
    const agent = () => v.msgs.filter((m) => m.t === "agent").at(-1);
    ov.send({ t: "html", html: "<div></div>" });
    await v.until(() => agent()?.held === false);
    ov.send({ t: "tray", held: true, shown: true });
    await v.until(() => agent()?.held === true);
    ov.close();
    await v.until(() => agent()?.off === true);
    // a late viewer sees no pill
    const late = await viewer(lv);
    await late.until(() => late.msgs.find((m) => m.t === "tabs"));
    expect(late.msgs.some((m) => m.t === "agent" && !m.off)).toBe(false);
    v.ws.close();
    late.ws.close();
  });

  it("shows a tab that loads: its address first, its title after, and drops it on close", async () => {
    const hold: ServerResponse[] = [];
    const site = createServer((req, res) => {
      res.setHeader("content-type", "text/html; charset=utf-8");
      if (req.url === "/slow") hold.push(res);
      else res.end("<title>Fast · page</title>");
    });
    await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
    const base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
    try {
      const lv = await start();
      const v = await viewer(lv);
      type T = { title: string; url: string; loading: boolean };
      const last = () => (v.msgs.filter((m) => m.t === "tabs").at(-1)?.tabs ?? []) as T[];
      const slow = await context.newPage();
      void slow.goto(`${base}/slow`).catch(() => undefined);
      const t = await v.until(() => last().find((x) => x.loading && x.url === `${base}/slow`));
      // never Chromium's "Loading <url>": the viewer shows the bare address
      expect(t.title).toBe("");
      await v.until(() => hold.length);
      hold[0]?.end("<title>Slow · page</title>");
      await v.until(() => last().find((x) => !x.loading && x.title === "Slow · page"));
      // closed while it loads: gone, no ghost tab
      const again = await context.newPage();
      void again.goto(`${base}/slow`).catch(() => undefined);
      await v.until(() => last().filter((x) => x.loading).length === 1);
      await again.close();
      await v.until(() => last().length === 2 && !last().some((x) => x.loading));
      v.ws.close();
    } finally {
      for (const r of hold) r.end();
      site.close();
    }
  });

  it("sends the site icon in the hub row: the page's link, else /favicon.ico, through Chrome", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
      "base64",
    );
    const ico = Buffer.concat([Buffer.from([0, 0, 1, 0, 1, 0]), Buffer.alloc(60, 7)]);
    const fetches: string[] = [];
    const site = createServer((req, res) => {
      if (req.url === "/i.png" || req.url === "/big.png" || req.url === "/favicon.ico")
        fetches.push(String(req.headers["sec-fetch-mode"] ?? ""));
      if (req.url === "/i.png") return res.end(png);
      // over the cap: the next choice
      if (req.url === "/big.png") return res.end(Buffer.concat([png, Buffer.alloc(30_000)]));
      if (req.url === "/favicon.ico") return res.end(ico);
      res.setHeader("content-type", "text/html; charset=utf-8");
      if (req.url === "/a") res.end("<link rel=icon href=/i.png><title>a</title>");
      else if (req.url === "/c")
        res.end("<link rel='shortcut icon' href=/big.png><title>c</title>");
      else res.end("<title>b</title>");
    });
    await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
    const base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
    try {
      await start();
      const icon = () => app.sent.filter((m) => m.t === "state").at(-1)?.icon as string | undefined;
      await page.goto(`${base}/a`);
      await until(() => icon() === `data:image/png;base64,${png.toString("base64")}`, 5000);
      await page.goto(`${base}/b`);
      await until(() => icon()?.startsWith("data:image/x-icon;base64,"), 5000);
      await page.goto(`${base}/c`);
      await new Promise((r) => setTimeout(r, 300));
      expect(icon()).toMatch(/^data:image\/x-icon;base64,/);
      // Chrome's own stack (Sec-Fetch headers), as a tab's own icon fetch: never a Node request
      expect(fetches.length).toBe(3);
      expect(fetches.every((m) => m === "no-cors")).toBe(true);
    } finally {
      site.close();
    }
  });

  it("puts the running workflow and its step in the hub row; null takes it away", async () => {
    const lv = await start();
    const state = () => app.sent.filter((m) => m.t === "state").at(-1);
    await page.setContent("<title>x</title>");
    lv.flow({ name: "x-post", step: 3, of: 7, at: "send" });
    await until(() => (state()?.flow as { step?: number } | undefined)?.step === 3, 5000);
    expect(state()?.flow).toEqual({ name: "x-post", step: 3, of: 7, at: "send" });
    // a repair step: no step count, the goal it works on, the caller's label
    lv.flow({ name: "x-post", type: "repair", label: "Figma", at: "send" });
    await until(() => (state()?.flow as { type?: string } | undefined)?.type === "repair", 5000);
    expect(state()?.flow).toEqual({ name: "x-post", type: "repair", label: "Figma", at: "send" });
    lv.flow(null);
    await until(() => state() !== undefined && !("flow" in (state() ?? {})), 5000);
  });

  it("lists the tabs in the hub row with each popup's opener; a tab line brings its tab to the front", async () => {
    await start();
    type T = { id: number; title: string; opener: number | null; on: boolean; ic: number };
    const tabs = () => (app.sent.filter((m) => m.t === "state").at(-1)?.tabs ?? []) as T[];
    await page.setContent("<title>main</title>");
    await until(() => tabs()[0]?.title === "main", 5000);
    const [pop] = await Promise.all([
      context.waitForEvent("page"),
      page.evaluate(() => void window.open("about:blank")),
    ]);
    await pop.setContent("<title>sign in</title>");
    // the title, the opener and the switch reach the hub in separate states
    await until(
      () =>
        tabs().length === 2 &&
        tabs()[1]?.title === "sign in" &&
        tabs()[1]?.on === true &&
        tabs()[1]?.opener != null,
      5000,
    );
    const [main, popup] = tabs() as [T, T];
    expect(main).toMatchObject({ opener: null, on: false, ic: -1 });
    // a page a page opened: shown at once, its opener named
    expect(popup).toMatchObject({ opener: main.id, on: true });
    app.emit({ t: "tab", tab: main.id });
    await until(() => tabs()[0]?.on === true && tabs()[1]?.on === false, 5000);
  });

  it("offers the saved accounts on a provider's page; a click signs in through the run, a forged key does nothing", async () => {
    const choices = {
      provider: "google",
      accounts: [
        { key: "google@ops", user: "ops@example.com", own: true },
        { key: "google", user: "me@example.com" },
      ],
    };
    const lv = await start(undefined, {
      accounts: async (url) => (url.startsWith("https://idp.test/") ? choices : null),
    });
    await context.route("https://**/*", (r) =>
      r.fulfill({ contentType: "text/html", body: "<title>t</title>" }),
    );
    const v = await viewer(lv);
    type M = { t: string; accounts?: unknown; text?: string; as?: string | null };
    const last = () => v.msgs.filter((m) => m.t === "tabs").at(-1) as M | undefined;
    await page.goto("https://idp.test/signin");
    await v.until(() => last()?.accounts);
    expect(last()?.accounts).toEqual(choices);
    // no run holds the session: the person signs in by hand
    v.send({ t: "signin", provider: "google", account: "google@ops" });
    await v.until(() => v.msgs.find((m) => m.t === "note" && /by hand/.test(String(m.text))));
    const calls: [Page, string, string][] = [];
    lv.signInBy(async (p, provider, account) => {
      calls.push([p, provider, account]);
      return "signed-in";
    });
    // a key the tab was never sent, or another provider: refused
    v.send({ t: "signin", provider: "google", account: "google@other" });
    v.send({ t: "signin", provider: "github", account: "google@ops" });
    v.send({ t: "signin", provider: "google", account: "google@ops" });
    await v.until(() =>
      v.msgs.find((m) => m.t === "note" && m.text === "Signed in as ops@example.com"),
    );
    expect(calls.map(([p, ...r]) => [p === page, ...r])).toEqual([[true, "google", "google@ops"]]);
    expect(v.msgs.filter((m) => m.t === "signing").map((m) => (m as M).as)).toEqual([
      "ops@example.com",
      null,
    ]);
    // a failed sign-in: the reason, and the button free again
    lv.signInBy(async () => {
      throw new Error("google@ops: the password box stayed up");
    });
    v.send({ t: "signin", provider: "google", account: "google" });
    await v.until(() => v.msgs.find((m) => m.t === "note" && /box stayed up/.test(String(m.text))));
    // off the provider's pages: no accounts
    await page.goto("https://app.test/");
    await v.until(() => last()?.accounts === null);
    v.ws.close();
  });

  it("a watched run gets no account button and refuses a sign-in", async () => {
    const lv = await start(async () => "http://x", {
      readOnly: true,
      accounts: async () => ({ provider: "google", accounts: [{ key: "google", user: "a@b.c" }] }),
    });
    let called = false;
    lv.signInBy(async () => {
      called = true;
      return "signed-in";
    });
    await context.route("https://**/*", (r) =>
      r.fulfill({ contentType: "text/html", body: "<title>t</title>" }),
    );
    const v = await viewer(lv);
    await page.goto("https://idp.test/signin");
    await v.until(() => v.msgs.find((m) => m.t === "tabs" && m.tabs));
    v.send({ t: "signin", provider: "google", account: "google" });
    await new Promise((r) => setTimeout(r, 300));
    expect(called).toBe(false);
    expect(v.msgs.filter((m) => m.t === "tabs").every((m) => m.accounts == null)).toBe(true);
    v.ws.close();
  });

  it("streams and clicks with no CDP (Firefox, WebKit)", async () => {
    const lv = await start(undefined, { noCdp: true });
    await page.setContent(
      "<body style='background:#c00'><button id=b style='position:fixed;left:0;top:0;width:200px;height:40px' onclick='this.textContent=\"hit\"'>b</button></body>",
    );
    const v = await viewer(lv);
    await v.until(() => v.msgs.find((m) => m.t === "tabs"));
    app.emit({ t: "visible", on: true });
    await v.until(() => v.frames() > 0);
    v.send({ t: "mouse", type: "down", x: 20, y: 20, button: "left", clickCount: 1 });
    v.send({ t: "mouse", type: "up", x: 20, y: 20, button: "left", clickCount: 1 });
    await expect.poll(() => page.textContent("#b")).toBe("hit");
    v.ws.close();
  });

  it("lands a click as one tap on a touch device (ios), on the release", async () => {
    const lv = await start(undefined, { touch: true });
    await page.setContent(
      "<div id=d style='position:fixed;inset:0'></div><script>window.seen=[];for(const e of ['touchstart','touchend','mousedown'])d.addEventListener(e,()=>seen.push(e))</script>",
    );
    const v = await viewer(lv);
    await v.until(() => v.msgs.find((m) => m.t === "tabs"));
    v.send({ t: "mouse", type: "down", x: 30, y: 30, button: "left", clickCount: 1 });
    await new Promise((r) => setTimeout(r, 150));
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
    v.send({ t: "mouse", type: "up", x: 30, y: 30, button: "left", clickCount: 1 });
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen.slice(0, 2)))
      .toEqual(["touchstart", "touchend"]);
    v.ws.close();
  });

  it.runIf(existsSync(TMUX))(
    "puts the task's Claude terminal beside the page: strip, pty, keys, scroll, copy (12-01)",
    async () => {
      const t = tmuxFixture();
      try {
        t.run("new-session", "-d", "-s", "t1", "-x", "80", "-y", "24", "cat");
        t.run("send-keys", "-t", "=t1:", "hello strip", "Enter");
        const lv = await start();
        lv.terminal({ tmux: t.bin, name: "t1" });
        const v = await viewer(lv);
        const hello = await v.until(() => v.msgs.find((m) => m.t === "hello"));
        expect(hello.term).toEqual({ name: "t1", ended: false });
        expect(JSON.stringify(hello)).not.toContain(t.bin);
        const line = await v.until(() => v.msgs.find((m) => m.t === "term-line"));
        // one clean line: the last block (899c8c3)
        expect(line.lines).toEqual(["hello strip"]);
        // the strip reads over one tmux control client, not a fork each second
        expect(t.run("list-clients", "-t", "=t1", "-F", "#{client_control_mode}")).toBe("1");
        // the panel: tmux attach in a pty at its first size, keys echo back
        const k = await termSock(lv);
        k.send({ t: "size", c: 80, r: 24 });
        await until(() => t.panels() === 1);
        k.send({ t: "in", d: "typed here\r" });
        await until(() => k.out().includes("typed here"));
        // wheel up: tmux copy mode; the next key leaves it, then reaches cat
        k.send({ t: "scroll", n: -3 });
        await until(() => t.query("#{pane_in_mode}") === "1");
        k.send({ t: "in", d: "z" });
        await until(() => t.query("#{pane_in_mode}") === "0");
        // the copy goes to the app's clipboard
        v.send({ t: "term-copy", text: "copied" });
        await until(() => app.sent.find((m) => m.t === "clip" && m.text === "copied"));
        k.ws.close();
        await until(() => t.panels() === 0);
        // terminal(null) closes every panel and tells the viewer
        const k2 = await termSock(lv);
        lv.terminal(null);
        expect(await k2.closed).toBe(4000);
        await v.until(() => v.msgs.find((m) => m.t === "term" && m.term === null));
        // no terminal: the control client goes too
        await until(() => t.run("list-clients") === "");
        v.ws.close();
      } finally {
        t.end();
      }
    },
  );

  it.runIf(existsSync(TMUX) && process.env.WEBKIT !== "off")(
    "WebKit, the viewer's panel attaches: the dock at 1280, the drawer under 900, in a hub pane; a stall names its stage (12-03)",
    async () => {
      const t = tmuxFixture();
      // WebKit: the app's hub is a WKWebView
      const wk = await webkit.launch();
      const shell = await wk.newContext({ viewport: { width: 1280, height: 800 } });
      try {
        t.run("new-session", "-d", "-s", "t1", "-x", "80", "-y", "24", "cat");
        t.run("send-keys", "-t", "=t1:", "hello panel", "Enter");
        const lv = await start();
        lv.terminal({ tmux: t.bin, name: "t1" });
        const v = await shell.newPage();
        await v.goto(`http://127.0.0.1:${lv.port}/?k=${lv.token}`);
        app.emit({ t: "visible", on: true });
        const screen = () =>
          v.evaluate(() => document.querySelector("#xt .xterm-rows")?.textContent ?? "");
        const look = () =>
          v.evaluate(() => {
            const c = document.documentElement.classList;
            return {
              dock: c.contains("tdock"),
              drawer: c.contains("tdrawer"),
              cover: document.getElementById("tcov")?.className,
            };
          });
        await expect.poll(look).toMatchObject({ dock: true, drawer: false });
        await expect.poll(screen, { timeout: 8_000 }).toContain("hello panel");
        expect((await look()).cover).toContain("hide");
        await until(() => t.panels() === 1);
        // under 900: the drawer; the pty closes until the strip opens it
        await v.setViewportSize({ width: 800, height: 700 });
        await until(() => t.panels() === 0);
        await expect.poll(look).toMatchObject({ dock: false, drawer: true });
        await v.click("#tstrip");
        await until(() => t.panels() === 1);
        await expect.poll(screen, { timeout: 8_000 }).toContain("hello panel");
        await v.close();
        // in a hub pane: a strip pane takes the drawer, the Focus main pane docks
        const hub = await shell.newPage();
        await hub.setViewportSize({ width: 1600, height: 900 });
        await hub.setContent(
          `<body style=margin:0><iframe id=f style='border:0;width:1200px;height:800px' src='http://127.0.0.1:${lv.port}/?k=${lv.token}&embed=1'></iframe>`,
        );
        const f = await (await hub.waitForSelector("#f")).contentFrame();
        if (!f) throw new Error("no frame");
        const tell = (m: object) =>
          hub.evaluate(
            (m) =>
              (document.getElementById("f") as HTMLIFrameElement).contentWindow?.postMessage(
                { hub: m },
                "*",
              ),
            m,
          );
        const fLook = () =>
          f.evaluate(() => {
            const c = document.documentElement.classList;
            return {
              dock: c.contains("tdock"),
              drawer: c.contains("tdrawer"),
              strip: c.contains("tstrip"),
            };
          });
        const fScreen = () =>
          f.evaluate(() => document.querySelector("#xt .xterm-rows")?.textContent ?? "");
        await f.waitForLoadState();
        // the panel opens while its pane is hidden (a hub pane before it lands): it must still attach once shown
        await hub.evaluate(() => {
          (document.getElementById("f") as HTMLElement).style.display = "none";
        });
        await tell({ t: "embed", tile: true, zoom: 0, bare: true, main: true, on: true });
        await f.waitForFunction(() => document.querySelector("#xt .xterm"));
        await new Promise((r) => setTimeout(r, 300));
        await hub.evaluate(() => {
          (document.getElementById("f") as HTMLElement).style.display = "";
        });
        await expect.poll(fScreen, { timeout: 8_000 }).toContain("hello panel");
        await tell({ t: "embed", tile: true, zoom: 0, bare: true, main: false, on: true });
        await expect.poll(fLook).toMatchObject({ dock: false, drawer: true });
        await f.click("#tstrip");
        await until(() => t.panels() === 1);
        await expect.poll(fScreen, { timeout: 8_000 }).toContain("hello panel");
        await tell({ t: "embed", tile: true, zoom: 0, bare: true, main: true, on: true });
        await expect.poll(fLook).toMatchObject({ dock: true, drawer: false });
        await until(() => t.panels() === 1);
        await expect.poll(fScreen, { timeout: 8_000 }).toContain("hello panel");
        // a hidden dock on a bare pane: no nav button, so the strip brings it back
        await f.click("#thide");
        await expect.poll(fLook).toMatchObject({ dock: false, drawer: false, strip: true });
        await until(() => t.panels() === 0);
        await f.click("#tstrip");
        await expect.poll(fLook).toMatchObject({ dock: true, strip: false });
        await until(() => t.panels() === 1);
        await hub.close();
        // a panel that never gets a size: after 10 s it names the stage and offers Retry
        const timed = await wk.newContext({ viewport: { width: 1600, height: 900 } });
        try {
          await timed.clock.install();
          const h2 = await timed.newPage();
          await h2.setContent(
            `<body style=margin:0><iframe id=f style='border:0;width:1200px;height:800px' src='http://127.0.0.1:${lv.port}/?k=${lv.token}&embed=1'></iframe>`,
          );
          const f2 = await (await h2.waitForSelector("#f")).contentFrame();
          if (!f2) throw new Error("no frame");
          await f2.waitForLoadState();
          // the terminal's box has no size: xterm cannot measure
          const noBox = await f2.addStyleTag({ content: "#xt{display:none!important}" });
          await h2.evaluate(
            (m) =>
              (document.getElementById("f") as HTMLIFrameElement).contentWindow?.postMessage(
                { hub: m },
                "*",
              ),
            { t: "embed", tile: true, zoom: 0, bare: true, main: true, on: true },
          );
          await f2.waitForFunction(() => document.querySelector("#xt .xterm"), null, {
            polling: 100,
          });
          await new Promise((r) => setTimeout(r, 500));
          await timed.clock.fastForward(11_000);
          await expect.poll(() => f2.textContent("#tct")).toContain("could not measure its size");
          expect(await f2.isHidden("#tretry")).toBe(false);
          await noBox.evaluate((el) => el.remove());
          await f2.click("#tretry");
          await until(() => t.panels() === 1);
        } finally {
          await timed.close();
        }
      } finally {
        await shell.close();
        await wk.close();
        t.end();
      }
    },
  );

  it("refuses a terminal socket from another origin, and any for a watched run", async () => {
    const lv = await start();
    lv.terminal({ tmux: TMUX, name: "none" });
    await expect(termSock(lv, "https://evil.test")).rejects.toThrow(/403/);
    await live?.close();
    await context.close();
    const ro = await start(undefined, { readOnly: true });
    ro.terminal({ tmux: TMUX, name: "none" });
    await expect(termSock(ro)).rejects.toThrow(/403/);
    expect((await get(ro.port, `/x/xterm.js?k=${ro.token}`)).status).toBe(404);
    for (const f of ["jpeg.js", "jpeg.wasm"])
      expect((await get(ro.port, `/x/${f}?k=${ro.token}`)).status).toBe(200); // the frame decoder: every viewer
    const v = await viewer(ro);
    expect((await v.until(() => v.msgs.find((m) => m.t === "hello"))).term).toBeNull();
    v.ws.close();
  });

  it("a popup that closes during its setup never becomes a tab, or the shown one", async () => {
    const lv = await start();
    const v = await viewer(lv);
    const tabs = () =>
      (v.msgs.filter((m) => m.t === "tabs").at(-1)?.tabs ?? []) as Array<{ on: boolean }>;
    await v.until(() => tabs().length === 1);
    const make = context.newCDPSession.bind(context);
    // gone before its CDP session is made
    context.newCDPSession = async (p) => {
      context.newCDPSession = make;
      await (p as Page).close();
      return make(p);
    };
    await page.evaluate(() => void window.open("about:blank"));
    await expect.poll(() => context.pages().length).toBe(1);
    await new Promise((r) => setTimeout(r, 500));
    expect(tabs()).toMatchObject([{ on: true }]);
    // gone while it is sized
    context.newCDPSession = async (p) => {
      context.newCDPSession = make;
      const size = (p as Page).setViewportSize.bind(p);
      (p as Page).setViewportSize = async (s) => {
        await size(s);
        await (p as Page).close();
      };
      return make(p);
    };
    await page.evaluate(() => void window.open("about:blank"));
    await expect.poll(() => context.pages().length).toBe(1);
    await new Promise((r) => setTimeout(r, 1_000));
    expect(tabs()).toMatchObject([{ on: true }]);
  });

  it("leaves no listener on the run's pages and context once closed", async () => {
    context = await browser.newContext();
    page = await context.newPage();
    const names = [
      "close",
      "request",
      "response",
      "load",
      "framenavigated",
      "filechooser",
      "download",
    ];
    const count = () => {
      const on = (e: unknown, n: string) => (e as NodeJS.EventEmitter).listenerCount(n);
      return [on(context, "page"), ...names.map((n) => on(page, n))];
    };
    const before = count();
    const lv = await startLiveView(context, {
      site: "example",
      scale: 1,
      dpr: 1,
      screen: SCREEN,
      main: page,
      host: async () => fakeHost().host,
      readOnly: true,
      suggest: false,
      log: () => undefined,
    });
    expect(count()).not.toEqual(before);
    await lv.close();
    expect(count()).toEqual(before);
  });

  it("closes once: the socket, the app, the registry", async () => {
    const lv = await start();
    await lv.close();
    await lv.close();
    expect(liveViewOf(context)).toBeNull();
    await expect.poll(() => app.closed()).toBe(true);
    live = null;
  });
});

describe("a watched run", () => {
  let browser: Browser;
  let dir = "";
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser.close();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("joins as a lazy row; Open shows it read-only at its own size; no viewer puts it back", async () => {
    // sockaddr_un holds 104 bytes: a short folder
    dir = mkdtempSync(join(tmpdir(), "abw-"));
    const sock = join(dir, "hub-1.sock");
    const hub = fakeHub(sock);
    await hub.up;
    const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
    const page = await context.newPage();
    await page.setContent("<title>Run</title><body>a run");
    const run = watchRun(
      context,
      {
        site: "example",
        scale: 1,
        dpr: 1,
        screen: SCREEN,
        main: page,
        suggest: false,
        log: () => undefined,
      },
      { id: "r1", kind: "worker", idleMs: 400 },
      { sock },
    );
    if (!run) throw new Error("no hub link");
    const watched = async () => {
      const url = await until(
        () =>
          hub.got.findLast((e) => e.t === "url" && typeof e.url === "string")?.url as
            | string
            | undefined,
      );
      const u = new URL(url);
      return viewer({ port: Number(u.port), token: u.searchParams.get("k") ?? "" } as LiveView);
    };
    try {
      expect(await until(() => hub.got.find((e) => e.t === "add"))).toMatchObject({
        id: "r1",
        kind: "worker",
        lazy: true,
        pausable: false,
      });
      // nobody opened it: no live view
      await new Promise((r) => setTimeout(r, 300));
      expect(hub.got.some((e) => e.t === "url")).toBe(false);
      // the hub's speed reaches the run's hands while nobody watches (WA-1503)
      hub.say({ t: "pace", k: 4 });
      await expect.poll(() => paceOf(page)).toBe(4);
      hub.say({ t: "pace", k: null });
      await expect.poll(() => paceOf(page)).toBe(1);

      hub.say({ t: "watch" });
      const v = await watched();
      const hello = await v.until(() => v.msgs.find((m) => m.t === "hello"));
      expect(hello).toMatchObject({ readOnly: true, fixed: true, window: false });
      expect(page.viewportSize()).toEqual({ width: 900, height: 600 });
      // a watched run is no session's view
      expect(liveViewOf(context)).toBeNull();

      // the pane closed: back to lazy
      v.ws.close();
      await until(() => hub.got.at(-1)?.t === "url" && hub.got.at(-1)?.url === null);
      hub.got.length = 0;
      hub.say({ t: "watch" });
      const again = await watched();
      again.ws.close();
      expect(page.viewportSize()).toEqual({ width: 900, height: 600 });
    } finally {
      await run.close();
    }
    await until(() => hub.ended === 1);
    await context.close();
    await hub.stop();
  });

  it("comes up while its page is busy in a JS loop, and after its first page closed", async () => {
    dir = mkdtempSync(join(tmpdir(), "abw-"));
    const sock = join(dir, "hub-1.sock");
    const hub = fakeHub(sock);
    await hub.up;
    const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
    const first = await context.newPage();
    const page = await context.newPage();
    await page.setContent("<title>Busy</title><body>busy");
    await first.close();
    const run = watchRun(
      context,
      {
        site: "example",
        scale: 1,
        dpr: 1,
        screen: SCREEN,
        main: first,
        suggest: false,
        log: () => undefined,
      },
      { id: "r2", kind: "run", idleMs: 5_000 },
      { sock },
    );
    if (!run) throw new Error("no hub link");
    try {
      await until(() => hub.got.find((e) => e.t === "add"));
      // the main thread pinned, as a hung Workday page (12-01): Page.enable and friends wait on it
      await page.evaluate(() => {
        setTimeout(() => {
          const e = Date.now() + 15_000;
          while (Date.now() < e);
        }, 0);
      });
      const t0 = Date.now();
      hub.say({ t: "watch" });
      const url = await until(
        () =>
          hub.got.find((e) => e.t === "url" && typeof e.url === "string")?.url as
            | string
            | undefined,
        12_000,
      );
      expect(Date.now() - t0).toBeLessThan(10_000);
      const u = new URL(url);
      const v = await viewer({
        port: Number(u.port),
        token: u.searchParams.get("k") ?? "",
      } as LiveView);
      expect(await v.until(() => v.msgs.find((m) => m.t === "hello"))).toMatchObject({
        readOnly: true,
      });
      v.ws.close();
    } finally {
      await run.close();
    }
    await context.close();
    await hub.stop();
  }, 40_000);

  it("holds the hub's ask: no page now, up on the run's next page with no second ask", async () => {
    dir = mkdtempSync(join(tmpdir(), "abw-"));
    const sock = join(dir, "hub-1.sock");
    const hub = fakeHub(sock);
    await hub.up;
    const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
    const first = await context.newPage();
    const run = watchRun(
      context,
      {
        site: "example",
        scale: 1,
        dpr: 1,
        screen: SCREEN,
        main: first,
        suggest: false,
        log: () => undefined,
      },
      { id: "r3", kind: "run", idleMs: 5_000 },
      { sock },
    );
    if (!run) throw new Error("no hub link");
    try {
      await until(() => hub.got.find((e) => e.t === "add"));
      await first.close();
      hub.say({ t: "watch" });
      await new Promise((r) => setTimeout(r, 500));
      expect(hub.got.some((e) => e.t === "url")).toBe(false);
      // the run opens a page: its view comes up by itself
      await context.newPage();
      const url = await until(
        () =>
          hub.got.find((e) => e.t === "url" && typeof e.url === "string")?.url as
            | string
            | undefined,
        8_000,
      );
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:/);
    } finally {
      await run.close();
    }
    await context.close();
    await hub.stop();
  }, 30_000);

  it("closes at once with an open in flight on a busy page", async () => {
    dir = mkdtempSync(join(tmpdir(), "abw-"));
    const sock = join(dir, "hub-1.sock");
    const hub = fakeHub(sock);
    await hub.up;
    const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
    const page = await context.newPage();
    await page.setContent("<title>Busy</title>");
    const run = watchRun(
      context,
      {
        site: "example",
        scale: 1,
        dpr: 1,
        screen: SCREEN,
        main: page,
        suggest: false,
        log: () => undefined,
      },
      { id: "r4", kind: "run" },
      { sock },
    );
    if (!run) throw new Error("no hub link");
    await until(() => hub.got.find((e) => e.t === "add"));
    await page.evaluate(() => {
      setTimeout(() => {
        const e = Date.now() + 20_000;
        while (Date.now() < e);
      }, 0);
    });
    hub.say({ t: "watch" });
    await new Promise((r) => setTimeout(r, 300));
    const t0 = Date.now();
    await run.close();
    expect(Date.now() - t0).toBeLessThan(5_000);
    await until(() => hub.ended === 1);
    await context.close();
    await hub.stop();
  }, 40_000);

  it("a filmed run (no viewport) opens at the film's size", async () => {
    dir = mkdtempSync(join(tmpdir(), "abw-"));
    const sock = join(dir, "hub-1.sock");
    const hub = fakeHub(sock);
    await hub.up;
    // a film launches with viewport null: the page has no size of its own
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    await page.setContent("<title>Film</title><body>a filmed run");
    const logs: string[] = [];
    const run = watchRun(
      context,
      {
        site: "example",
        scale: 1,
        dpr: 1,
        screen: SCREEN,
        fixed: { w: 1280, h: 800 },
        main: page,
        suggest: false,
        log: (l) => void logs.push(l),
      },
      { id: "f1", kind: "flow", idleMs: 400 },
      { sock },
    );
    if (!run) throw new Error("no hub link");
    try {
      await until(() => hub.got.find((e) => e.t === "add"));
      hub.say({ t: "watch" });
      const url = await until(
        () =>
          hub.got.findLast((e) => e.t === "url" && typeof e.url === "string")?.url as
            | string
            | undefined,
      );
      const u = new URL(url);
      const v = await viewer({
        port: Number(u.port),
        token: u.searchParams.get("k") ?? "",
      } as LiveView);
      expect(await v.until(() => v.msgs.find((m) => m.t === "hello"))).toMatchObject({
        fixed: true,
      });
      expect(logs.some((l) => l.includes("cannot be watched"))).toBe(false);
      v.ws.close();
    } finally {
      await run.close();
    }
    await until(() => hub.ended === 1);
    await context.close();
    await hub.stop();
  });

  it.skipIf(!!missingNeeds(["ffmpeg"]).length)(
    "a filmed page: the film and the hub each get frames, the page keeps the film's size",
    async () => {
      dir = mkdtempSync(join(tmpdir(), "abw-"));
      const sock = join(dir, "hub-1.sock");
      const take = join(dir, "take");
      const hub = fakeHub(sock);
      await hub.up;
      const context = await browser.newContext({ viewport: null });
      const film = await filmContext(context, { dir: take, size: { width: 800, height: 600 } });
      const page = await context.newPage();
      // a moving page: both screencasts keep getting frames
      await page.setContent(
        "<title>Film</title><b id=n>0</b><script>let i=0;setInterval(()=>n.textContent=++i,30)</script>",
      );
      const size = () => page.evaluate(() => [innerWidth, innerHeight]);
      const filmed = async () => {
        const d = (await readdir(take)).find((f) => f.endsWith("-frames"));
        return d ? (await readdir(join(take, d))).length : 0;
      };
      // more film frames than n, within 5 s
      const filmsPast = async (n: number) => {
        for (const end = Date.now() + 5000; (await filmed()) <= n; ) {
          if (Date.now() > end) throw new Error(`film stuck at ${n} frames`);
          await new Promise((r) => setTimeout(r, 50));
        }
      };
      const before = await size();
      try {
        await filmsPast(3);
        const run = watchRun(
          context,
          {
            site: "example",
            scale: 1,
            dpr: 1,
            screen: SCREEN,
            fixed: { w: before[0] as number, h: before[1] as number },
            main: page,
            suggest: false,
          },
          { id: "f2", kind: "flow", idleMs: 60_000 },
          { sock },
        );
        if (!run) throw new Error("no hub link");
        await until(() => hub.got.find((e) => e.t === "add"));
        hub.say({ t: "watch" });
        const url = await until(
          () =>
            hub.got.findLast((e) => e.t === "url" && typeof e.url === "string")?.url as
              | string
              | undefined,
        );
        const u = new URL(url);
        const v = await viewer({
          port: Number(u.port),
          token: u.searchParams.get("k") ?? "",
        } as LiveView);
        hub.say({ t: "visible", on: true });
        const atWatch = await filmed();
        await v.until(() => v.frames() > 5);
        await filmsPast(atWatch + 5);
        expect(await size()).toEqual(before);
        v.ws.close();
        await run.close();
        const atClose = await filmed();
        await filmsPast(atClose + 5);
        expect(await size()).toEqual(before);
        await film.stop();
        const pane = JSON.parse(
          await readFile(
            join(take, (await readdir(take)).find((f) => f.endsWith(".json")) as string),
            "utf8",
          ),
        ) as { size: number[] };
        expect(pane.size).toEqual(before);
      } finally {
        await film.stop();
        await context.close();
        await hub.stop();
      }
    },
    60_000,
  );
});
