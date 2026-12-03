import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startExplore } from "../src/explore/server.js";

/** A reCAPTCHA checkbox stand-in: a click ticks it and tells the page. Same origin (the explore browser skips loopback cross-origin frames). */
const ANCHOR = `<div id="recaptcha-anchor" role="checkbox" aria-checked="false" style="width:28px;height:28px;background:#ccc"
  onclick="this.setAttribute('aria-checked','true'); parent.postMessage('ticked','*')"></div>`;
const anchor = (q = "") =>
  `<iframe title="reCAPTCHA" width="300" height="80" src="/recaptcha/api2/anchor?k=x${q}"></iframe>`;

const PAGES: Record<string, string> = {
  // a Cloudflare-like wall: its words go once the box is ticked
  "/wall": `<p id="t">Verify you are human</p>${anchor()}
    <script>addEventListener('message', () => { document.getElementById('t').textContent = 'Welcome' })</script>`,
  // a form that wants the box ticked before submit: no wall words
  "/form": `<form onsubmit="return false"><input aria-label="Email">${anchor()}<button>Next</button></form>`,
  // reCAPTCHA v3: a badge, nothing to tick
  "/quiet": `<form onsubmit="return false"><button>Next</button></form>${anchor("&size=invisible")}`,
  // a picture challenge, and no model that sees
  "/grid": `<p>Verify you are human</p>
    <iframe title="recaptcha challenge" width="400" height="500" src="/recaptcha/api2/bframe?k=x"></iframe>`,
};

describe("explore: captcha walls and widgets point to {cmd:captcha}", () => {
  let dir: string;
  let web: Server;
  let base: string;
  let port: number;
  let done: Promise<void>;
  let token: string;
  const send = async (cmd: Record<string, unknown>) => {
    const r = await fetch(`http://127.0.0.1:${port}/`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(cmd),
    });
    return (await r.json()) as Record<string, unknown>;
  };

  beforeAll(async () => {
    web = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      if (path === "/recaptcha/api2/anchor") return res.end(ANCHOR);
      if (path === "/recaptcha/api2/bframe")
        return res.end('<div id="rc-imageselect">pick the buses</div>');
      res.end(PAGES[path] ?? "<p>none</p>");
    });
    await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
    dir = await mkdtemp(join(tmpdir(), "explore-captcha-"));
    ({ done, token, port } = await startExplore({
      site: "scratch",
      port: 0,
      tokenFile: join(dir, "explore.token"),
      recordingsDir: join(dir, "recordings"),
      captcha: { eyes: null, attempts: 1 },
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    }));
  }, 30_000);
  afterAll(async () => {
    await send({ cmd: "close" }).catch(() => undefined);
    await done;
    expect(existsSync(join(dir, "explore.token"))).toBe(false);
    await new Promise<void>((r) => web.close(() => r()));
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("open solves a wall once and says so; the wall is gone", async () => {
    const got = await send({ cmd: "open", url: `${base}/wall` });
    expect(got.captcha).toMatchObject({ solved: true, kind: "checkbox", triesLeft: 1 });
    expect(got.captcha).not.toHaveProperty("next");
    expect(got.wall).toBeNull();
  }, 60_000);

  it("an act on a form with a widget names it; captcha ticks it", async () => {
    await send({ cmd: "open", url: `${base}/form` });
    const click = await send({ cmd: "click", hints: { role: "button", name: "Next" } });
    expect(click.captcha).toMatchObject({
      seen: "widget",
      triesLeft: 2,
      next: '{"cmd":"captcha"} before you submit',
    });
    const solved = await send({ cmd: "captcha" });
    expect(solved).toMatchObject({ solved: true, triesLeft: 1 });
    expect(solved).not.toHaveProperty("next");
  }, 60_000);

  it("an invisible reCAPTCHA badge is no captcha", async () => {
    await send({ cmd: "open", url: `${base}/quiet` });
    const click = await send({ cmd: "click", hints: { role: "button", name: "Next" } });
    expect(click).not.toHaveProperty("captcha");
  }, 60_000);

  it("no eyes on a picture: a person at once; tries run out on the page", async () => {
    const opened = await send({ cmd: "open", url: `${base}/grid` });
    expect(opened.captcha).toMatchObject({ solved: false, kind: "grid", code: "no-eyes" });
    expect(String((opened.captcha as { next: string }).next)).toMatch(
      /^a person.*no model that sees/,
    );
    expect(opened.wall).toMatchObject({ kind: "captcha" });
    expect(await send({ cmd: "captcha" })).toMatchObject({ code: "no-eyes", triesLeft: 0 });
    // tries spent: open no longer solves, it points to a person
    const again = await send({ cmd: "open", url: `${base}/grid`, reload: true });
    expect(again.captcha).toEqual({
      seen: "wall",
      triesLeft: 0,
      next: "a person: say what the step is and wait",
    });
  }, 60_000);
});
