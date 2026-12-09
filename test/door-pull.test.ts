// The desk's pull from wren's door (src/app/door-pull.ts): a fake door, real SDK handlers.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as restate from "@restatedev/restate-sdk";
import { describe, expect, it } from "vitest";
import {
  type Call,
  type DoorPost,
  plainContext,
  pullFromDoor,
  SLEPT_RETRY_MS,
  type SleepWatch,
  sleepWatch,
} from "../src/app/door-pull.js";
import { startRunner } from "../src/runtime/index.js";

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
const unb64 = (s: string) => JSON.parse(Buffer.from(s, "base64").toString());
const call = (handler: string, input: unknown, extra: Partial<Call> = {}): Call => ({
  id: `inv_${handler}`,
  attempt: 1,
  service: "desk",
  handler,
  input: b64(input),
  headers: { "x-caller": "wren:test" },
  cancel: false,
  ...extra,
});
const quiet = () => {};

/** A door that hands out `queue` once, then nothing; records every post. */
function fakeDoor(queue: Call[], answer?: (path: string, body: unknown) => unknown) {
  const posts: { path: string; body: Record<string, unknown>; headers?: Record<string, string> }[] =
    [];
  let handed = false;
  const door: DoorPost = async (path, body, headers) => {
    posts.push({ path, body: body as Record<string, unknown>, ...(headers ? { headers } : {}) });
    if (path === "/rt/register") return { status: 200, text: "{}" };
    if (path === "/rt/claim") {
      if (handed) {
        await new Promise((r) => setTimeout(r, 20));
        return { status: 200, text: JSON.stringify({ calls: [] }) };
      }
      handed = true;
      return { status: 200, text: JSON.stringify({ calls: queue }) };
    }
    if (path === "/rt/renew") return { status: 200, text: JSON.stringify({ cancel: false }) };
    if (path === "/rt/finish") return { status: 200, text: "{}" };
    const a = answer?.(path, body);
    return a === undefined
      ? { status: 404, text: JSON.stringify({ message: "nope" }) }
      : { status: 200, text: JSON.stringify(a) };
  };
  const finished = () => posts.filter((p) => p.path === "/rt/finish");
  return { door, posts, finished };
}

const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
};

const desk = restate.service({
  name: "desk",
  handlers: {
    status: async (ctx: restate.Context, req: { site: string }) => ({
      site: req.site,
      by: ctx.request().headers.get("x-caller"),
      id: ctx.request().id,
      step: await ctx.run("read", () => "ok"),
    }),
    refuse: async () => {
      throw new restate.TerminalError("no such site", { errorCode: 400 });
    },
    flaky: async () => {
      throw new Error("site down");
    },
    hidden: restate.handlers.handler({ ingressPrivate: true }, async () => 1),
  },
  options: { retryPolicy: { maxAttempts: 7 } },
});

describe("pullFromDoor", () => {
  it("registers each handler, runs a call and finishes with its value", async () => {
    const f = fakeDoor([call("status", { site: "linkedin" })]);
    const p = await pullFromDoor({
      door: f.door,
      services: [desk],
      retry: { maxAttempts: 1500 },
      concurrency: 2,
      log: quiet,
    });
    await until(() => f.finished().length === 1);
    await p.stop();
    expect(f.posts[0]).toEqual({
      path: "/rt/register",
      body: {
        services: [
          {
            name: "desk",
            handlers: [
              { name: "status", private: false },
              { name: "refuse", private: false },
              { name: "flaky", private: false },
              { name: "hidden", private: true },
            ],
          },
        ],
      },
    });
    const fin = f.finished()[0]?.body as { id: string; attempt: number; value: string };
    expect(fin.id).toBe("inv_status");
    expect(unb64(fin.value)).toEqual({
      site: "linkedin",
      by: "wren:test",
      id: "inv_status",
      step: "ok",
    });
  });

  it("a TerminalError ends the call; any other error fails it on the service's policy", async () => {
    const f = fakeDoor([call("refuse", {}), call("flaky", {})]);
    const p = await pullFromDoor({
      door: f.door,
      services: [desk],
      retry: { maxAttempts: 1500 },
      concurrency: 4,
      log: quiet,
    });
    await until(() => f.finished().length === 2);
    await p.stop();
    const by = new Map(f.finished().map((x) => [x.body.id, x.body]));
    expect(by.get("inv_refuse")).toMatchObject({
      error: { message: "no such site", code: 400 },
      terminal: true,
    });
    expect(by.get("inv_flaky")).toMatchObject({
      error: { message: "site down" },
      terminal: false,
      retry: { maxAttempts: 7 },
    });
  });

  it("a run the Mac slept through goes back with a delay, no failure; a TerminalError still ends", async () => {
    const f = fakeDoor([call("refuse", {}), call("flaky", {})], (path) =>
      path === "/rt/release" ? {} : undefined,
    );
    const slept: SleepWatch = { slept: () => true, settling: () => false, stop: () => {} };
    const p = await pullFromDoor({
      door: f.door,
      services: [desk],
      retry: { maxAttempts: 1 },
      concurrency: 4,
      log: quiet,
      sleep: slept,
    });
    await until(() => f.posts.some((x) => x.path === "/rt/release") && f.finished().length === 1);
    await p.stop();
    expect(f.posts.find((x) => x.path === "/rt/release")?.body).toEqual({
      id: "inv_flaky",
      attempt: 1,
      delayMs: SLEPT_RETRY_MS,
    });
    expect(f.finished().map((x) => x.body.id)).toEqual(["inv_refuse"]);
  });

  it("sleepWatch: a late tick marks a wake; runs that span it or fail inside the grace slept", () => {
    let t = 1_000_000;
    const w = sleepWatch({ tickMs: 5_000, gapMs: 30_000, graceMs: 180_000, now: () => t });
    expect(w.slept(t - 1)).toBe(false);
    const started = t;
    t += 10 * 60_000; // lid shut ten minutes; no tick ran
    expect(w.slept(started)).toBe(true);
    expect(w.settling()).toBe(true);
    w.stop();
  });

  it("a door that refuses the register does not stop the desk: it registers later, then claims", async () => {
    const f = fakeDoor([call("status", { site: "x" })]);
    let refusals = 2;
    const door: DoorPost = (path, body, headers) =>
      path === "/rt/register" && refusals-- > 0
        ? Promise.resolve({ status: 404, text: "old build" })
        : f.door(path, body, headers);
    const logs: string[] = [];
    const p = await pullFromDoor({
      door,
      services: [desk],
      retry: {},
      concurrency: 1,
      retryMs: 5,
      log: (m) => logs.push(m),
    });
    await until(() => f.finished().length === 1);
    await p.stop();
    expect(logs.filter((m) => m === "door pull: register refused")).toHaveLength(2);
    expect(f.posts.map((x) => x.path).slice(0, 2)).toEqual(["/rt/register", "/rt/claim"]);
  });

  it("a call wren cancelled before it ran ends with 409, unrun", async () => {
    const f = fakeDoor([call("status", { site: "x" }, { cancel: true })]);
    const p = await pullFromDoor({
      door: f.door,
      services: [desk],
      retry: {},
      concurrency: 1,
      log: quiet,
    });
    await until(() => f.finished().length === 1);
    await p.stop();
    expect(f.finished()[0]?.body).toMatchObject({
      error: { message: "cancelled", code: 409 },
      terminal: true,
    });
  });

  it("a handler the desk does not have is a terminal 404", async () => {
    const f = fakeDoor([call("gone", {})]);
    const p = await pullFromDoor({
      door: f.door,
      services: [desk],
      retry: {},
      concurrency: 1,
      log: quiet,
    });
    await until(() => f.finished().length === 1);
    await p.stop();
    expect(f.finished()[0]?.body).toMatchObject({ error: { code: 404 }, terminal: true });
  });
});

describe("plainContext", () => {
  const ctx = (state = { cancel: false }, answer?: (path: string, body: unknown) => unknown) => {
    const f = fakeDoor([], answer);
    return {
      f,
      ctx: plainContext(call("x", {}), f.door, state, quiet) as unknown as restate.Context,
    };
  };

  it("a capped run retries, then throws a TerminalError, as Restate", async () => {
    const { ctx: c } = ctx();
    let n = 0;
    const p = c.run(
      "write",
      async () => {
        n++;
        throw new Error("refused");
      },
      { maxRetryAttempts: 3, initialRetryInterval: { milliseconds: 1 } },
    );
    await expect(p).rejects.toBeInstanceOf(restate.TerminalError);
    expect(n).toBe(3);
  });

  it("a write run capped at one try runs once", async () => {
    const { ctx: c } = ctx();
    let n = 0;
    await expect(
      c.run(
        "send",
        async () => {
          n++;
          throw new Error("timeout");
        },
        { maxRetryAttempts: 1 },
      ),
    ).rejects.toThrow("timeout");
    expect(n).toBe(1);
  });

  it("an uncapped run throws its error: the call retries whole", async () => {
    const { ctx: c } = ctx();
    const p = c.run("read", async () => {
      throw new Error("blip");
    });
    await expect(p).rejects.not.toBeInstanceOf(restate.TerminalError);
  });

  it("a cancel stops at the next step", async () => {
    const state = { cancel: false };
    const { ctx: c } = ctx(state);
    expect(await c.run("a", () => 1)).toBe(1);
    state.cancel = true;
    await expect(c.run("b", () => 2)).rejects.toMatchObject({ code: 409 });
  });

  it("clients call through the door with the idempotency key and delay", async () => {
    const { f, ctx: c } = ctx(undefined, (path) =>
      path.endsWith("/send?delay=5000ms") ? { invocationId: "inv_1" } : { results: [] },
    );
    const got = await c
      .serviceClient<{ renew: (x: unknown) => Promise<unknown> }>({ name: "desk" })
      .renew({ names: ["a"] }, restate.rpc.opts({ idempotencyKey: "remake a 1" }));
    expect(got).toEqual({ results: [] });
    c.serviceSendClient<{ renew: (x: unknown) => Promise<unknown> }>({ name: "desk" }).renew(
      { names: ["b"] },
      restate.rpc.sendOpts({ idempotencyKey: "remake b 1", delay: { seconds: 5 } }),
    );
    await until(() => f.posts.length === 2);
    expect(f.posts).toEqual([
      { path: "/desk/renew", body: { names: ["a"] }, headers: { "idempotency-key": "remake a 1" } },
      {
        path: "/desk/renew/send?delay=5000ms",
        body: { names: ["b"] },
        headers: { "idempotency-key": "remake b 1" },
      },
    ]);
  });

  it("a door refusal is a TerminalError with its status; an unknown ctx member throws by name", async () => {
    const { ctx: c } = ctx();
    await expect(
      c.serviceClient<{ nope: () => Promise<unknown> }>({ name: "desk" }).nope(),
    ).rejects.toMatchObject({ code: 404, message: "nope" });
    expect(() => (c as unknown as { workflowClient: unknown }).workflowClient).toThrow(
      "ctx.workflowClient is not served here",
    );
  });

  it("a name the door does not serve runs on the local runner; the same key twice is one run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "door-local-"));
    let runs = 0;
    const rotate = restate.service({
      name: "Rotate",
      handlers: {
        go: async (ctx: restate.Context, x: { n: number }) => ctx.run("rotate", () => ++runs + x.n),
      },
    });
    const runner = await startRunner({ file: join(dir, "r.db"), services: [rotate], pollMs: 20 });
    try {
      const f = fakeDoor([], () => ({ results: [] }));
      const c = plainContext(call("x", {}), f.door, { cancel: false }, quiet, {
        ingress: runner.ingress,
        atDoor: (name) => name !== "Rotate",
      }) as unknown as restate.Context;
      const send = () =>
        c
          .serviceSendClient<{ go: (ctx: unknown, x: { n: number }) => Promise<number> }>({
            name: "Rotate",
          })
          .go({ n: 10 }, restate.rpc.sendOpts({ idempotencyKey: "keyRotate a 1" })).invocationId;
      const [a, b] = [await send(), await send()];
      expect(a).toBe(b);
      const got = await c
        .serviceClient<{ go: (ctx: unknown, x: { n: number }) => Promise<number> }>({
          name: "Rotate",
        })
        .go({ n: 10 }, restate.rpc.opts({ idempotencyKey: "keyRotate a 1" }));
      expect(got).toBe(11);
      expect(runs).toBe(1);
      await c
        .serviceClient<{ renew: (ctx: unknown, x: unknown) => Promise<unknown> }>({ name: "desk" })
        .renew({});
      expect(f.posts.map((p) => p.path)).toEqual(["/desk/renew"]);
    } finally {
      await runner.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
