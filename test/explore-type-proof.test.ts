import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startExplore } from "../src/explore/server.js";

/** Fixes in code for lines explore.md used to carry (designs/2026-12-15-command-help.md). */
describe("type with hints, proof after typing, site notes", () => {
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

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "ab-type-"));
    web = createServer((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.end(`<button>Elsewhere</button>
        <div role="textbox" aria-label="Editor" contenteditable="true" style="min-height:40px;border:1px solid"></div>`);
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
  }, 30_000);
  afterAll(async () => {
    await send({ cmd: "close" }).catch(() => undefined);
    await done;
    web.close();
    await new Promise((r) => setTimeout(r, 500));
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("types into the control at hints, clicked first, and journals it as that control's input", async () => {
    await send({ cmd: "open", url: `http://localhost:${webPort}/` });
    await send({ cmd: "click", hints: { role: "button", name: "Elsewhere" } });
    const r = await send({ cmd: "type", hints: { role: "textbox", name: "Editor" }, text: "hi" });
    expect(r.status).toBe(200);
    expect(r.body.journaled).not.toBe(false);
    const text = await send({
      cmd: "code_eval",
      js: "document.querySelector('[contenteditable]').textContent",
    });
    expect(text.body.result).toBe("hi");
    const j = await send({ cmd: "journal", last: 2 });
    const kinds = (j.body.actions as { kind: string }[]).map((a) => a.kind);
    expect(kinds).toEqual(["click", "input"]);
  }, 30_000);

  it("refuses proof on a page with typed values, and runs again after a load", async () => {
    const r = await send({ cmd: "proof", widths: [390] });
    expect(r.status).toBe(500);
    expect(String(r.body.error)).toMatch(/would lose what was typed/);
    await send({ cmd: "open", url: `http://localhost:${webPort}/?again`, reload: true });
    const ok = await send({ cmd: "proof", widths: [390] });
    expect(ok.status).toBe(200);
  }, 60_000);

  it("reads a site's notes by name, and none for a host with none", async () => {
    const g = await send({ cmd: "siteNotes", site: "google" });
    expect(Object.keys(g.body.siteNotes as object)).toEqual(["google"]);
    const none = await send({ cmd: "siteNotes" });
    expect(none.body.siteNotes).toEqual({});
  }, 30_000);
});
