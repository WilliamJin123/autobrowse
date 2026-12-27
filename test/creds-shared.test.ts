import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** SSM over HTTP, as much of it as the login commands use. `down`: it refuses every write. */
const rows = new Map<string, { value: string; at: number }[]>();
const ssm = { down: false };
let server: Server;

function answer(op: string, i: Record<string, unknown>): [number, unknown] {
  const no = (t: string): [number, unknown] => [400, { __type: t, message: t }];
  const row = (Name: string, at = rows.get(Name)?.length ?? 0) => {
    const v = rows.get(Name)?.[at - 1];
    return v
      ? { Name, Type: "SecureString", Value: v.value, Version: at, LastModifiedDate: v.at / 1000 }
      : null;
  };
  const name = String(i.Name);
  if (ssm.down && /^(Put|Delete)/.test(op)) return no("ExpiredTokenException");
  if (op === "PutParameter") {
    const had = rows.get(name) ?? [];
    if (had.length && !i.Overwrite) return no("ParameterAlreadyExists");
    rows.set(name, [...had, { value: String(i.Value), at: Date.now() }]);
    return [200, { Version: had.length + 1 }];
  }
  if (op === "DeleteParameter") return rows.delete(name) ? [200, {}] : no("ParameterNotFound");
  if (op === "GetParameters")
    return [200, { Parameters: (i.Names as string[]).map((n) => row(n)).filter(Boolean) }];
  if (op === "GetParameter") {
    const [n = "", v] = name.split(":");
    const Parameter = row(n, v ? Number(v) : undefined);
    return Parameter ? [200, { Parameter }] : no("ParameterNotFound");
  }
  if (op === "GetParameterHistory")
    return rows.has(name)
      ? [200, { Parameters: rows.get(name)?.map((_, k) => row(name, k + 1)) }]
      : no("ParameterNotFound");
  if (op === "DescribeParameters") {
    const at = `${(i.ParameterFilters as { Values: string[] }[])[0]?.Values[0]}/`;
    const here = [...rows.keys()].filter(
      (n) => n.startsWith(at) && !n.slice(at.length).includes("/"),
    );
    return [200, { Parameters: here.map((n) => row(n)) }];
  }
  return no(`Unknown${op}`);
}

beforeAll(async () => {
  server = createServer((q, r) => {
    let body = "";
    q.on("data", (d) => {
      body += d;
    });
    q.on("end", () => {
      const op = String(q.headers["x-amz-target"]).split(".")[1] ?? "";
      const [code, out] = answer(op, JSON.parse(body || "{}"));
      r.writeHead(code, { "content-type": "application/x-amz-json-1.1" });
      r.end(JSON.stringify(out));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});
afterAll(() => server.close());

/** One Mac: its own credentials file, the same shared store. */
function mac() {
  const file = join(mkdtempSync(join(tmpdir(), "ab-shared-")), "credentials.json");
  const run = (args: string[], stdin = "") =>
    new Promise<{ code: number; out: string }>((done) => {
      const child = execFile(
        join(import.meta.dirname, "../bin/autobrowse"),
        ["creds", ...args],
        {
          env: {
            ...process.env,
            CREDENTIALS_FILE: file,
            CREDENTIALS_CIPHER: "none",
            CREDENTIALS_SHARED: "ssm",
            AWS_ENDPOINT_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            AWS_ACCESS_KEY_ID: "x",
            AWS_SECRET_ACCESS_KEY: "x",
          },
        },
        (err, stdout, stderr) =>
          done({ code: err ? Number(err.code ?? 1) : 0, out: stdout + stderr }),
      );
      child.stdin?.end(stdin);
    });
  return {
    run,
    set: (site: string, password: string) =>
      run(["set", site], JSON.stringify({ username: "u@x.co", password })),
    holds: (site: string) =>
      JSON.parse(readFileSync(file, "utf8")).sites[site]?.password as string | undefined,
    waiting: () => Object.keys(JSON.parse(readFileSync(`${file}.waiting.json`, "utf8"))),
  };
}
const shared = (site: string) =>
  [...rows]
    .find(([n]) => n.endsWith(`/AUTOBROWSE_CRED_${site}_PASSWORD`) && !n.includes("removed"))?.[1]
    .at(-1)?.value;

describe("logins and the shared store", () => {
  it("keeps a login the shared store refused, says so, and sends it with the next one", async () => {
    const a = mac();
    await a.set("one", "P1");
    expect(shared("ONE")).toBe("P1");
    ssm.down = true;
    const refused = await a.set("one", "P2");
    ssm.down = false;
    expect(refused.out).toContain("one: kept here, not yet in the shared store");
    expect(refused.out).not.toContain("P2");
    expect([a.holds("one"), shared("ONE"), a.waiting()]).toEqual(["P2", "P1", ["one"]]);
    await a.set("other", "O1");
    expect([shared("ONE"), a.waiting()]).toEqual(["P2", []]);
    expect((await a.run(["push"])).out).toContain("nothing is waiting");
  }, 60_000);

  it("never sends over another machine's later login; push by name or pull decides", async () => {
    const [a, b] = [mac(), mac()];
    ssm.down = true;
    await a.set("two", "MINE");
    ssm.down = false;
    await b.set("two", "THEIRS");
    const r = await a.run(["push"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("two: not sent, another machine changed it too");
    expect([a.holds("two"), shared("TWO"), a.waiting()]).toEqual(["MINE", "THEIRS", ["two"]]);

    await a.run(["pull", "two", "--overwrite"]);
    expect([a.holds("two"), a.waiting()]).toEqual(["THEIRS", []]);
    // What the pull replaced can be put back, and by name it goes over the other.
    const mine = (await a.run(["history", "two"])).out.trim().split("\n").length - 1;
    await a.run(["restore", "two", String(mine), "--yes"]);
    expect([a.holds("two"), shared("TWO")]).toEqual(["MINE", "MINE"]);
  }, 60_000);
});
