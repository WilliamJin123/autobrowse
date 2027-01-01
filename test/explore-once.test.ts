import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { journalOf, restore, restorePlan } from "../src/app/task-resume.js";
import type { Command } from "../src/explore/commands.js";
import { type Explorer, startExplore } from "../src/explore/server.js";
import { fileSendJournal, type SendJournal } from "../src/sites/send-journal.js";

/** designs/2026-12-10-task-resume.md R2, R3 on a real session. */
describe("explore: once acts and the restore", () => {
  let dir: string;
  let ex: Explorer;
  let once: SendJournal;
  const send = async (cmd: Record<string, unknown>) => {
    const r = await fetch(`http://127.0.0.1:${ex.port}/`, {
      method: "POST",
      headers: { authorization: `Bearer ${ex.token}` },
      body: JSON.stringify(cmd),
    });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const page = `data:text/html,${encodeURIComponent(
    `<title>0</title><label>First name <input id="f"></label>
<button onclick="document.body.append(Object.assign(document.createElement('p'),{textContent:'Thank you '+Date.now()}))">Submit application</button>
<button onclick="void 0">Submit dead</button>
<button onclick="void 0">Next</button>`,
  )}`;
  const submit = { cmd: "click", hints: { role: "button", name: "Submit application" } };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "explore-once-"));
    await mkdir(join(dir, "mem"));
    once = fileSendJournal(join(dir, "mem", "sends"));
    ex = await startExplore({
      site: "scratch",
      port: 0,
      once,
      journalFile: join(dir, "mem", "journal.jsonl"),
      tokenFile: join(dir, "explore.token"),
      recordingsDir: join(dir, "recordings"),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    });
    const o = await send({ cmd: "open", url: page });
    expect(o.status).toBe(200);
  }, 30_000);
  afterAll(async () => {
    await send({ cmd: "close" }).catch(() => undefined);
    await ex.done;
    await new Promise((r) => setTimeout(r, 500));
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("refuses an unmarked submit click; lets Next through", async () => {
    const r = await send(submit);
    expect(r.status).toBe(500);
    expect(String(r.body.error)).toMatch(/"once": true/);
    expect((await send({ cmd: "click", hints: { role: "button", name: "Next" } })).status).toBe(
      200,
    );
  }, 30_000);

  it("a marked submit runs once and is kept as sent", async () => {
    expect((await send({ ...submit, id: "submit-1", once: true })).status).toBe(200);
    expect(once.get("submit-1")).toMatchObject({ submitted: true, verdict: { verdict: "sent" } });
  }, 30_000);

  it("an earlier session's record with no verdict holds the act until resend", async () => {
    once.start({
      key: "submit-2",
      site: "scratch",
      method: "explore",
      path: "click",
      account: null,
      input: {},
    });
    once.submitted("submit-2");
    const held = await send({ ...submit, id: "submit-2", once: true });
    expect(held.status).toBe(409);
    expect(String(held.body.error)).toMatch(/may have gone out/);
    expect((await send({ ...submit, id: "submit-2b", once: true, resend: true })).status).toBe(200);
  }, 30_000);

  it("a click the page ignores is not sent, and the same id may act again", async () => {
    const dead = {
      cmd: "click",
      hints: { role: "button", name: "Submit dead" },
      id: "submit-dead",
      once: true,
    };
    for (const _ of [1, 2]) {
      const r = await send(dead);
      expect(r.status).toBe(200);
      expect(r.body.send).toMatchObject({
        verdict: "not_sent",
        reason: expect.stringMatching(/did nothing/),
      });
    }
    expect(once.get("submit-dead")?.verdict).toMatchObject({ verdict: "not_sent" });
  }, 60_000);

  it("a miss is kept as not sent, so the same id may act again", async () => {
    for (const _ of [1, 2]) {
      const r = await send({
        cmd: "click",
        hints: { role: "button", name: "Submit nothing here" },
        id: "submit-3",
        once: true,
      });
      expect(r.status).toBe(500);
      expect(r.body).not.toHaveProperty("repeat");
    }
    expect(once.get("submit-3")?.verdict).toMatchObject({
      verdict: "not_sent",
      how: "before_submit",
    });
  }, 60_000);

  it("restore fills the page's fields again from the journal", async () => {
    expect(
      (
        await send({
          cmd: "fill",
          hints: { role: "textbox", name: "First name" },
          value: "William",
        })
      ).status,
    ).toBe(200);
    const plan = restorePlan(journalOf(join(dir, "mem")));
    expect(plan.cmds).toEqual([
      { cmd: "fill", hints: expect.objectContaining({ name: "First name" }), value: "William" },
    ]);
    expect((await send({ cmd: "open", url: page, reload: true })).status).toBe(200);
    const got = await restore(plan, (c) => ex.exec(c as Command));
    expect(got).toEqual({ done: ["First name"], stopped: null, lost: [] });
    const v = await ex.exec({
      cmd: "code_eval",
      js: "document.getElementById('f').value",
    } as Command);
    expect(JSON.stringify(v)).toMatch(/William/);
    expect(existsSync(join(dir, "mem", "journal.jsonl"))).toBe(true);
  }, 30_000);
});
