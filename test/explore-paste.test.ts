import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pasteRefusal } from "../src/explore/paste.js";
import { startExplore } from "../src/explore/server.js";

describe("pasteRefusal", () => {
  const ok = { url: "https://outlook.office.com/mail/", preset: false, wall: null, captcha: false };
  it("allows a routine page", () => expect(pasteRefusal(ok)).toBeNull());
  it("refuses tests, sign-ins and captcha pages", () => {
    expect(pasteRefusal({ ...ok, url: "https://www.hackerrank.com/test/x" })).toMatch(/test page/);
    expect(pasteRefusal({ ...ok, url: "https://app.codesignal.com/a" })).toMatch(/test page/);
    expect(pasteRefusal({ ...ok, preset: true })).toMatch(/test page/);
    expect(pasteRefusal({ ...ok, wall: { kind: "login" } })).toMatch(/sign-in/);
    expect(pasteRefusal({ ...ok, captcha: true })).toMatch(/captcha/);
  });
});

describe("paste", () => {
  let dir: string;
  let web: Server;
  let webPort: number;
  let port: number;
  let done: Promise<void>;
  let token: string;
  const send = async (cmd: Record<string, unknown>) => {
    const r = await fetch(`http://127.0.0.1:${port}/`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(cmd),
    });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const evalJs = async (js: string) => (await send({ cmd: "code_eval", js })).body.result;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "ab-paste-"));
    web = createServer((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.end(`<div role="textbox" aria-label="Body" contenteditable="true" style="min-height:40px"></div>
        <textarea aria-label="Notes"></textarea>
        <div role="textbox" aria-label="Own" contenteditable="true" style="min-height:40px"></div>
        <input type="password" aria-label="Secret">
        <script>
          let pastes = 0;
          document.addEventListener("paste", () => { pastes++; window.pastes = pastes; });
          document.querySelector('[aria-label=Own]').addEventListener("paste", (e) => {
            e.preventDefault();
            e.target.textContent = "own:" + e.clipboardData.getData("text/plain");
          });
        </script>`);
    }).listen(0);
    webPort = (web.address() as AddressInfo).port;
    ({ done, token, port } = await startExplore({
      site: "scratch",
      port: 0,
      tokenFile: join(dir, "explore.token"),
      idleMinutes: 0,
      recordingsDir: join(dir, "recordings"),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    }));
    await send({ cmd: "open", url: `http://localhost:${webPort}/` });
  }, 30_000);
  afterAll(async () => {
    await send({ cmd: "close" }).catch(() => undefined);
    await done;
    web.close();
    await new Promise((r) => setTimeout(r, 500));
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("pastes lines into a rich editor in one act, fires a paste event, and journals the input", async () => {
    const r = await send({
      cmd: "paste",
      hints: { role: "textbox", name: "Body" },
      text: "Hi,\n\nLine two",
    });
    expect(r.status).toBe(200);
    expect(r.body.by).toBe("insert");
    expect(await evalJs("document.querySelector('[aria-label=Body]').innerText")).toMatch(
      /^Hi,\n\n+Line two\n?$/,
    );
    expect(await evalJs("window.pastes")).toBe(1);
    const j = await send({ cmd: "journal", last: 2 });
    expect((j.body.actions as { kind: string }[]).map((a) => a.kind)).toEqual(["click", "input"]);
  }, 30_000);

  it("pastes into a textarea", async () => {
    await send({ cmd: "paste", hints: { role: "textbox", name: "Notes" }, text: "a\nb" });
    expect(await evalJs("document.querySelector('textarea').value")).toBe("a\nb");
  }, 30_000);

  it("lets an editor's own paste handler take it", async () => {
    const r = await send({ cmd: "paste", hints: { role: "textbox", name: "Own" }, text: "x" });
    expect(r.body.by).toBe("editor");
    expect(await evalJs("document.querySelector('[aria-label=Own]').textContent")).toBe("own:x");
  }, 30_000);

  it("refuses a password box", async () => {
    const r = await send({ cmd: "paste", hints: { css: "input[type=password]" }, text: "x" });
    expect(r.status).toBe(500);
    expect(String(r.body.error)).toMatch(/place/);
  }, 30_000);
});
