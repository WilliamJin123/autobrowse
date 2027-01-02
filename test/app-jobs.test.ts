import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type JobsOptions, jobKey, jobs } from "../src/app/jobs.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const ledger = () => {
  const d = mkdtempSync(join(tmpdir(), "jobs-"));
  dirs.push(d);
  return join(d, "jobs.jsonl");
};
const door = (output: Awaited<ReturnType<JobsOptions["door"]["output"]>>): JobsOptions["door"] => ({
  send: async () => ({ invocationId: "inv_1", status: "Accepted", attachable: true }),
  result: () => new Promise(() => undefined),
  output: async () => output,
});

describe("jobs", () => {
  it("one key per call: same input, same key; other input, other key", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    const key = (site: string) => jobKey("sites", "status", { site }, now);
    expect(key("x")).toBe(key("x"));
    expect(key("x")).not.toBe(key("y"));
  });

  it("a read is a new job the next day; an act never is", () => {
    const over = (service: string, handler: string, input: unknown) => {
      const [early, late, next] = ["01T00:00", "01T23:59", "02T00:00"].map((t) =>
        jobKey(service, handler, input, new Date(`2027-01-${t}:00Z`)),
      );
      expect(late).toBe(early);
      return next === early ? "one job" : "new job";
    };
    const call = (method: string) => ({ site: "x", method, path: "/2/tweets" });
    expect(over("sites", "call", call("GET"))).toBe("new job");
    expect(over("sites", "caps", undefined)).toBe("new job");
    expect(over("sites", "call", call("POST"))).toBe("one job");
    expect(over("sites", "keyRotate", { name: "k" })).toBe("one job");
    expect(over("do", "run", { method: "GET" })).toBe("one job");
  });

  it("peek: 470 is still running, 200 the value, else the error", async () => {
    const at = (status: number, body: string) =>
      jobs({ door: door({ done: true, status, body }), ledger: ledger() }).peek("inv_1");
    expect(await jobs({ door: door({ done: false }), ledger: ledger() }).peek("inv_1")).toEqual({
      id: "inv_1",
      done: false,
    });
    expect(await at(200, '{"a":1}')).toEqual({
      id: "inv_1",
      done: true,
      ok: true,
      value: { a: 1 },
    });
    expect(await at(500, "boom")).toMatchObject({ done: true, ok: false, error: "HTTP 500: boom" });
  });

  it("list reads the ledger and skips a cut line", async () => {
    const file = ledger();
    const row = {
      id: "inv_1",
      service: "sites",
      handler: "status",
      key: "k",
      by: null,
      why: null,
      at: "t",
    };
    writeFileSync(file, `${JSON.stringify(row)}\n{"id":"inv_2","ser`);
    expect(await jobs({ door: door({ done: false }), ledger: file }).list()).toEqual([row]);
  });

  it("a repeat start is one ledger row; wait gives up at the timeout", async () => {
    let at = "2027-01-01T09:00:00.000Z";
    const j = jobs({
      door: door({ done: false }),
      ledger: ledger(),
      now: () => new Date(at),
    });
    await j.start("sites", "status", { site: "x" }, { by: "s1" });
    const first = at;
    at = "2027-01-01T17:00:00.000Z";
    const again = await j.start("sites", "status", { site: "x" });
    expect(again.key).toBe(jobKey("sites", "status", { site: "x" }, new Date(at)));
    // how old the answer is, not when it was asked for again
    expect(again).toMatchObject({ at: first, by: "s1" });
    expect(await j.list()).toHaveLength(1);
    expect(await j.wait("inv_1", 10)).toEqual({ id: "inv_1", done: false });
  });
});
