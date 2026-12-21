import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { doorOf, ingress } from "../src/app/client.js";
import { upkeepSchedules } from "../src/app/upkeep.js";

const servers: Array<{ close(): void }> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

/** A door that answers every submit with one id and every output with a body. */
async function fakeDoor() {
  const seen: Array<{ method?: string; url?: string; auth?: string; idem?: string }> = [];
  const server = createServer((req: IncomingMessage, res) => {
    seen.push({
      method: req.method,
      url: req.url,
      auth: req.headers.authorization,
      idem: req.headers["idempotency-key"] as string | undefined,
    });
    req.resume();
    res.setHeader("content-type", "application/json");
    if (req.url?.endsWith("/output")) return res.end(JSON.stringify({ day: "2026-12-21" }));
    res.end(JSON.stringify({ invocationId: "inv_door1", status: "Accepted" }));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

const tokenFile = () => {
  const f = join(mkdtempSync(join(tmpdir(), "door-")), "token.env");
  writeFileSync(f, "DURABLE_DOOR_TOKEN=t0k\nDURABLE_DATABASE_URL=postgres://x@/durable\n");
  return f;
};

describe("runtime door", () => {
  it("sqlite: no door; door: the URL, and the token only on first use", () => {
    const base = { durableDoorUrl: "http://127.0.0.1:4780/", durableTokenFile: "/nope" };
    expect(doorOf({ ...base, runtime: "sqlite" })).toBeNull();
    const d = doorOf({ ...base, runtime: "door" });
    expect(d?.url).toBe("http://127.0.0.1:4780");
    expect(() => d?.token()).toThrow(/cannot read \/nope/);
  });

  it("sends a job to the door with the bearer and the key; reads its output there", async () => {
    const door = await fakeDoor();
    const api = ingress({
      door: doorOf({ runtime: "door", durableDoorUrl: door.url, durableTokenFile: tokenFile() }),
      runner: "/never/opened.sqlite",
    });
    const sent = await api.job.send("sites", "caps", {}, { key: "k1" });
    expect(sent.invocationId).toBe("inv_door1");
    expect(await api.job.output("inv_door1")).toEqual({
      done: true,
      status: 200,
      body: '{"day":"2026-12-21"}',
    });
    expect(door.seen).toEqual([
      { method: "POST", url: "/sites/caps/send", auth: "Bearer t0k", idem: "k1" },
      {
        method: "GET",
        url: "/restate/invocation/inv_door1/output",
        auth: "Bearer t0k",
        idem: undefined,
      },
    ]);
  });

  it("a stalled door: the send tries again with its key till the door takes it, then gives up", async () => {
    // Holds the first `hang` requests unanswered, as a door under SIGSTOP does.
    let hang = 2;
    const idems: Array<string | undefined> = [];
    const server = createServer((req, res) => {
      idems.push(req.headers["idempotency-key"] as string | undefined);
      req.resume();
      if (hang-- > 0) return;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ invocationId: "inv_late", status: "Accepted" }));
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    servers.push({ close: () => server.closeAllConnections() });
    servers.push(server);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const door = doorOf({ runtime: "door", durableDoorUrl: url, durableTokenFile: tokenFile() });
    const api = ingress({ door, runner: "/never/opened.sqlite", tryMs: 100, sendMs: 2_000 });
    expect((await api.job.send("sites", "caps", {}, { key: "k2" })).invocationId).toBe("inv_late");
    expect(idems).toEqual(["k2", "k2", "k2"]);

    hang = Number.POSITIVE_INFINITY;
    const short = ingress({ door, runner: "/never/opened.sqlite", tryMs: 100, sendMs: 300 });
    await expect(short.job.send("sites", "caps", {}, { key: "k3" })).rejects.toThrow(
      /did not take sites\/caps in 0.3 s.*same job \(key k3\)/,
    );
    await expect(short.job.output("inv_late")).rejects.toThrow(/did not answer in 0.1 s/);
  });

  it("upkeep: one schedule per pass, each on service Upkeep", () => {
    expect(upkeepSchedules().map((s) => [s.name, s.service, s.handler])).toEqual([
      ["autobrowse-disk", "Upkeep", "disk"],
      ["autobrowse-probe", "Upkeep", "probe"],
      ["autobrowse-upstream", "Upkeep", "upstream"],
    ]);
  });
});
