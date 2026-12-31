import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  type CallTry,
  callFile,
  type DoneActs,
  fileCodeStores,
  fileDoneActs,
  markSubmitted,
  withCall,
  writeCallFile,
} from "../src/browser/attempt.js";
import { runCode } from "../src/browser/code.js";
import { defineFlow, flowRunner, type Op } from "../src/browser/flow.js";
import { NeedsHuman } from "../src/browser/session.js";

describe("a retried call never repeats an irreversible act", () => {
  let posts = 0;
  /** `/b` does not answer. */
  let down = false;
  const server = createServer((q, r) => {
    if (down && q.url === "/b") return void q.socket.destroy();
    if (q.url === "/post") posts += 1;
    r.writeHead(200, { "content-type": "text/html" }).end(
      "<title>t</title><button onclick=\"fetch('/post')\">Post</button>",
    );
  });
  const ready = new Promise<string>((ok) =>
    server.listen(0, "127.0.0.1", () =>
      ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`),
    ),
  );
  afterAll(() => server.close());

  it("the retry stops before the post; a new call posts", async () => {
    const url = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-done-"));
    const runner = flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
      { pace: null, done: fileDoneActs(join(dir, "done")) },
    );
    let breakAfter = true;
    const post = defineFlow<undefined, void>({
      site: "scratch",
      name: "post",
      async run(fp) {
        await fp.open(url);
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Post" },
          {
            goal: "post it",
            irreversible: true,
          },
        );
        await fp.wait(300);
        if (breakAfter) throw new Error("net::ERR_INTERNET_DISCONNECTED after the post");
      },
    });
    // cut off after the post began: held for a person, never a retryable interrupt
    await expect(withCall("inv-1 step", () => runner.run(post, undefined))).rejects.toBeInstanceOf(
      NeedsHuman,
    );
    expect(posts).toBe(1);
    breakAfter = false;
    await expect(withCall("inv-1 step", () => runner.run(post, undefined))).rejects.toBeInstanceOf(
      NeedsHuman,
    );
    expect(posts).toBe(1);
    await withCall("inv-2 step", () => runner.run(post, undefined));
    expect(posts).toBe(2);
  }, 60_000);

  const runnerIn = (dir: string, done: DoneActs) =>
    flowRunner(
      {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
      { pace: null, done },
    );

  it("killed between the click and its done mark: the replay stops, though it took fewer acts to get there", async () => {
    const url = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-started-"));
    const done = fileDoneActs(join(dir, "done"));
    // The process died here: the click went out, the done mark never reached the disk.
    const killed: DoneActs = {
      ...done,
      add: () => {
        throw new Error("killed");
      },
    };
    let signIn = true;
    const post = defineFlow<undefined, void>({
      site: "scratch",
      name: "post-killed",
      async run(fp) {
        await fp.open(url);
        // the first try signs in on its way; the next one is signed in already
        if (signIn) await fp.act({ kind: "hover" }, { css: "button" }, { goal: "sign in" });
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Post" },
          { goal: "post it", irreversible: true },
        );
        await fp.wait(300);
      },
    });
    const before = posts;
    const run = (d: DoneActs) =>
      withCall("inv-3 step", () => runnerIn(dir, d).run(post, undefined));
    await expect(run(killed)).rejects.toThrow("killed");
    await expect.poll(() => posts).toBe(before + 1);
    signIn = false;
    const again = await run(done).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(NeedsHuman);
    expect((again as Error).message).toContain("may have gone through");
    expect(posts).toBe(before + 1);
  }, 60_000);

  it("a control that was not found leaves no mark: the retry posts", async () => {
    const url = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-unfound-"));
    const runner = runnerIn(dir, fileDoneActs(join(dir, "done")));
    let name = "Publish";
    const act = defineFlow<{ op: Op }, void>({
      site: "scratch",
      name: "post-unfound",
      async run(fp, { op }) {
        await fp.open(url);
        await fp.act(
          op,
          { role: "button", name },
          { goal: "post it", irreversible: true, timeoutMs: 500 },
        );
        await fp.wait(300);
      },
    });
    const before = posts;
    // a script gets its try with no wait for a visible control: its own path to "not found"
    for (const op of [{ kind: "click" }, { kind: "script", js: "(el) => el.click()" }] as Op[]) {
      const call = `inv-4 ${op.kind}`;
      name = "Publish";
      await expect(withCall(call, () => runner.run(act, { op }))).rejects.toThrow();
      name = "Post";
      await withCall(call, () => runner.run(act, { op }));
    }
    expect(posts).toBe(before + 2);
  }, 60_000);

  it("two acts with one goal in code: a retry skips the done one and does the second", async () => {
    const url = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-twice-"));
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
        done: fileDoneActs(join(dir, "done")),
        codeStores: fileCodeStores(join(dir, "code")),
      },
    );
    const act = `await fp.act({ kind: "click" }, { role: "button", name: "Post" }, { goal: "post it", irreversible: true });
      await fp.wait(300);`;
    const twice = defineFlow<undefined, void>({
      site: "scratch",
      name: "post-twice",
      async run(fp) {
        await runCode(fp, {
          code: `await fp.open("${url}a"); ${act} await fp.read({ css: "title" });
            await fp.open("${url}b"); if (!(await fp.has({ css: "body" }))) return; ${act}`,
        });
      },
    });
    const before = posts;
    const call = () => withCall("inv-6 step", () => runner.run(twice, undefined));
    down = true;
    await call().catch(() => undefined);
    expect(posts).toBe(before + 1);
    down = false;
    await call();
    expect(posts).toBe(before + 2);
    // both went through: a third try repeats neither
    await call();
    expect(posts).toBe(before + 2);
  }, 60_000);

  it("reads a file an older version wrote, its act named by its place in the run", async () => {
    const url = await ready;
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-old-"));
    writeCallFile(join(dir, "done"), "inv-5 step", {
      at: Date.now(),
      acts: ["scratch/post-old 0 post it"],
    });
    const post = defineFlow<undefined, void>({
      site: "scratch",
      name: "post-old",
      async run(fp) {
        await fp.open(url);
        await fp.act(
          { kind: "click" },
          { role: "button", name: "Post" },
          { goal: "post it", irreversible: true },
        );
      },
    });
    const before = posts;
    const runner = runnerIn(dir, fileDoneActs(join(dir, "done")));
    await expect(withCall("inv-5 step", () => runner.run(post, undefined))).rejects.toThrow(
      "already went through",
    );
    expect(posts).toBe(before);
  }, 60_000);
});

describe("the submit hook", () => {
  it("runs once, as the submit step starts, before the act (a send journal writes it to disk)", async () => {
    const seen: string[] = [];
    const t: CallTry = { key: "send k", submitted: false, onSubmit: () => seen.push("hook") };
    await withCall(
      "send k",
      async () => {
        seen.push("before");
        markSubmitted();
        seen.push("act");
        markSubmitted(); // a second irreversible act in the same call: no second hook
        expect(t.submitted).toBe(true);
      },
      t,
    );
    expect(seen).toEqual(["before", "hook", "act"]);
  });

  it("a hook that throws stops the act, and the call is not submitted", async () => {
    const t: CallTry = {
      key: "send k",
      submitted: false,
      onSubmit: () => {
        throw new Error("disk full");
      },
    };
    let acted = false;
    await expect(
      withCall(
        "send k",
        async () => {
          markSubmitted();
          acted = true;
        },
        t,
      ),
    ).rejects.toThrow("disk full");
    expect(acted).toBe(false);
    expect(t.submitted).toBe(false);
  });

  it("a call without a hook marks submitted as it did", async () => {
    const t: CallTry = { key: "inv step", submitted: false };
    await withCall("inv step", async () => markSubmitted(), t);
    expect(t.submitted).toBe(true);
  });
});

describe("a done-acts file that cannot be read", () => {
  it("reads as an act that may be done: the retry stops for a person", () => {
    const dir = mkdtempSync(join(tmpdir(), "autobrowse-torn-"));
    const done = fileDoneActs(dir);
    done.begin("inv", "post it");
    writeFileSync(callFile(dir, "inv"), "");
    expect(done.begun("inv", "post it")).toBe(true);
    // which act it held is lost, so any act of that call may be the one
    expect(done.begun("inv", "another")).toBe(true);
    expect(done.has("inv", "post it")).toBe(false);
    // a later mark does not make the lost ones known again
    done.add("inv", "third");
    expect(done.has("inv", "third")).toBe(true);
    expect(done.begun("inv", "post it")).toBe(true);
    expect(done.begun("other call", "post it")).toBe(false);
  });
});
