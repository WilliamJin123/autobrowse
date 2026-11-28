import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type HubAdd, joinHub } from "../src/browser/live-hub.js";
import type { HostEvent } from "../src/explore/overlay-host.js";

const ADD: HubAdd = { id: "s1", site: "example", kind: "explore", lazy: false, pausable: true };

/** A hub on a Unix socket: records each session's lines, says hello first. */
function fakeHub(path: string, hello: object = { t: "hello", v: 1, pid: 777 }) {
  const got: HostEvent[] = [];
  const conns: Socket[] = [];
  const server: Server = createServer((c) => {
    conns.push(c);
    c.write(`${JSON.stringify(hello)}\n`);
    let rest = "";
    c.setEncoding("utf8");
    c.on("data", (d: string) => {
      rest += d;
      for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
        got.push(JSON.parse(rest.slice(0, i)));
        rest = rest.slice(i + 1);
      }
    });
    c.on("error", () => undefined);
  });
  const up = new Promise<void>((ok) => server.listen(path, ok));
  return {
    got,
    up,
    say: (e: object) => {
      for (const c of conns) c.write(`${JSON.stringify(e)}\n`);
    },
    stop: () =>
      new Promise<void>((ok) => {
        for (const c of conns) c.destroy();
        server.close(() => ok());
      }),
  };
}

async function until<T>(fn: () => T | undefined | false | null, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("live hub link", () => {
  let dir = "";
  const hubs: Array<ReturnType<typeof fakeHub>> = [];
  const sockIn = () => {
    // sockaddr_un holds 104 bytes: a short folder
    dir = mkdtempSync(join(tmpdir(), "abh-"));
    return join(dir, "hub-1.sock");
  };
  afterEach(async () => {
    for (const h of hubs.splice(0)) await h.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("starts a hub when a person is needed, joins, and sends what the live view says", async () => {
    const sock = sockIn();
    let starts = 0;
    const link = joinHub(ADD, {
      sock,
      start: async (p) => {
        starts++;
        const h = fakeHub(p);
        hubs.push(h);
        await h.up;
      },
    });
    if (!link) throw new Error("no link");
    expect(await link.ready(true)).toBe(true);
    expect(starts).toBe(1);
    const hub = hubs[0];
    if (!hub) throw new Error("no hub");
    const host = link.host();
    expect(host.pid).toBe(777);
    host.send({ t: "open", url: "http://127.0.0.1:1/?k=x" });
    host.send({ t: "attention", why: "a code", html: "<b>x</b>" });
    await until(() => hub.got.length >= 3);
    expect(hub.got[0]).toEqual({ t: "add", ...ADD });
    expect(hub.got[1]).toEqual({ t: "url", url: "http://127.0.0.1:1/?k=x" });
    // the hub draws its own text: page html never crosses
    expect(hub.got[2]).toEqual({ t: "attention", why: "a code" });
    const seen: HostEvent[] = [];
    host.on((e) => seen.push(e));
    hub.say({ t: "pause", held: true });
    await until(() => seen.find((e) => e.t === "pause"));
    link.close();
  });

  it("joins a hub already running without starting one", async () => {
    const sock = sockIn();
    const hub = fakeHub(sock);
    hubs.push(hub);
    await hub.up;
    const link = joinHub(ADD, {
      sock,
      start: () => Promise.reject(new Error("started")),
    });
    expect(await link?.ready(true)).toBe(true);
    await until(() => hub.got.find((e) => e.t === "add"));
    link?.close();
  });

  it("a lazy run never starts a hub; it joins when one starts", async () => {
    const sock = sockIn();
    let starts = 0;
    const link = joinHub(
      { ...ADD, lazy: true },
      {
        sock,
        start: async () => {
          starts++;
        },
      },
    );
    if (!link) throw new Error("no link");
    await new Promise((r) => setTimeout(r, 150));
    expect(link.connected).toBe(false);
    const hub = fakeHub(sock);
    hubs.push(hub);
    await hub.up;
    await until(() => hub.got.find((e) => e.t === "add" && e.lazy === true));
    expect(starts).toBe(0);
    link.close();
  });

  it("on a hub crash: the live view's host exits; the next ask starts a hub and replays the row", async () => {
    const sock = sockIn();
    const link = joinHub(ADD, {
      sock,
      start: async (p) => {
        const h = fakeHub(p);
        hubs.push(h);
        await h.up;
      },
    });
    if (!link) throw new Error("no link");
    await link.ready(true);
    const host = link.host();
    const seen: HostEvent[] = [];
    host.on((e) => seen.push(e));
    host.send({ t: "open", url: "http://127.0.0.1:1/?k=x" });
    host.send({ t: "state", title: "T", url: "https://a", needs: "", held: false, agent: true });
    const first = hubs[0];
    if (!first) throw new Error("no hub");
    await until(() => first.got.length >= 3);
    await first.stop();
    hubs.length = 0;
    await until(() => seen.find((e) => e.t === "exit"));
    expect(link.connected).toBe(false);
    // the dead connection's listeners are gone: a new host gets the next events
    const again = link.host();
    again.send({ t: "attention", why: "sign in" });
    const second = await until(() => hubs[0]);
    await until(() => second.got.length >= 4);
    expect(second.got.map((e) => e.t)).toEqual(["add", "url", "state", "attention"]);
    // calm drops the ask from the replay
    again.send({ t: "calm" });
    await until(() => second.got.some((e) => e.t === "calm"));
    link.close();
  });

  it("refuses a hub of another version", async () => {
    const sock = sockIn();
    const hub = fakeHub(sock, { t: "hello", v: 0 });
    hubs.push(hub);
    await hub.up;
    const link = joinHub(ADD, { sock, start: async () => undefined });
    // the start does nothing: no hub of ours ever answers
    expect(await link?.ready(false)).toBe(false);
    link?.close();
  });

  it("is off with a folder other users can open, a path past 103 bytes, or tests with no socket", async () => {
    const sock = sockIn();
    chmodSync(dir, 0o755);
    const logs: string[] = [];
    expect(joinHub(ADD, { sock, log: (l) => logs.push(l) })).toBeNull();
    expect(logs[0]).toMatch(/open to other users/);
    expect(joinHub(ADD, { sock: join(dir, "x".repeat(120)) })).toBeNull();
    expect(joinHub(ADD)).toBeNull();
  });
});
