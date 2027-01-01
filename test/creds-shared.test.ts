import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** One S3 object over HTTP, with versions and conditional writes. `mode` down: it refuses; hang: it never answers. */
const kept: { id: string; etag: string; body: Buffer; at: Date }[] = [];
const s3 = { mode: "up" as "up" | "down" | "hang" };
let server: Server;
beforeAll(async () => {
  server = createServer((q, r) => {
    const parts: Buffer[] = [];
    q.on("data", (d: Buffer) => parts.push(d));
    q.on("end", () => {
      if (s3.mode === "hang") return;
      const say = (code: number, body: Buffer | string = "", head = {}) =>
        r.writeHead(code, head).end(body);
      const no = (code: number, name: string) =>
        say(code, `<Error><Code>${name}</Code><Message>${name}</Message></Error>`);
      if (s3.mode === "down") return no(403, "ExpiredToken");
      const url = new URL(q.url ?? "/", "http://x");
      const now = kept[0];
      if (q.method === "PUT") {
        const { "if-match": is, "if-none-match": none } = q.headers;
        if (!is && !none) return no(403, "AccessDenied");
        if (none ? now : now?.etag !== is) return no(412, "PreconditionFailed");
        const id = `v${kept.length + 1}`;
        kept.unshift({ id, etag: `"${id}"`, body: Buffer.concat(parts), at: new Date() });
        return say(200, "", { etag: `"${id}"` });
      }
      if (url.searchParams.has("versions"))
        return say(
          200,
          `<ListVersionsResult><IsTruncated>false</IsTruncated>${kept
            .map(
              (v) =>
                `<Version><Key>logins/v1.json.gz</Key><VersionId>${v.id}</VersionId><LastModified>${v.at.toISOString()}</LastModified><Size>${v.body.length}</Size></Version>`,
            )
            .join("")}</ListVersionsResult>`,
          { "content-type": "application/xml" },
        );
      const id = url.searchParams.get("versionId");
      const one = id ? kept.find((v) => v.id === id) : now;
      if (!one) return no(404, "NoSuchKey");
      if (q.headers["if-none-match"] === one.etag) return say(304);
      return say(200, one.body, { etag: one.etag });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** One Mac: its own sealed copy, the same bucket. */
function mac() {
  const file = join(mkdtempSync(join(tmpdir(), "ab-shared-")), "credentials.json");
  const run = (args: string[], stdin = "") =>
    new Promise<{ code: number; out: string; ms: number }>((done) => {
      const from = performance.now();
      const child = execFile(
        join(import.meta.dirname, "../bin/autobrowse"),
        ["creds", ...args],
        {
          env: {
            ...process.env,
            CREDENTIALS_FILE: file,
            CREDENTIALS_CIPHER: "none",
            CREDENTIALS_SHARED: "s3",
            LOGINS_BUCKET: "logins",
            AUTOBROWSE_NOTIFY: "off",
            AWS_ENDPOINT_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            AWS_ACCESS_KEY_ID: "x",
            AWS_SECRET_ACCESS_KEY: "x",
          },
        },
        (err, stdout, stderr) =>
          done({
            code: err ? Number(err.code ?? 1) : 0,
            out: stdout + stderr,
            ms: performance.now() - from,
          }),
      );
      child.stdin?.end(stdin);
    });
  return {
    run,
    set: (site: string, password: string, username = "u@x.co") =>
      run(["set", site], JSON.stringify({ username, password })),
  };
}
const doc = () => JSON.parse(gunzipSync((kept[0] as (typeof kept)[0]).body).toString("utf8"));
const inS3 = (site: string) => doc().logins[site]?.cred.password as string | undefined;

describe("logins in one S3 file", () => {
  it("keeps a login S3 refused, says so, and sends it with the next one", async () => {
    const a = mac();
    expect((await a.run(["init"])).out).toContain("made: 0 logins");
    expect((await a.run(["init"])).code).not.toBe(0);
    await a.set("one", "P1");
    expect(inS3("one")).toBe("P1");
    s3.mode = "down";
    const refused = await a.set("one", "P2");
    s3.mode = "up";
    expect(refused.out).toContain("one: kept here, not yet in S3");
    expect(refused.out).not.toContain("P2");
    expect(inS3("one")).toBe("P1");
    await a.set("other", "O1");
    expect(inS3("one")).toBe("P2");
    expect((await a.run(["push"])).out).toContain("nothing is waiting");
  }, 60_000);

  it("never sends over another machine's change; push by name or pull decides, and all of it can be undone", async () => {
    const [a, b] = [mac(), mac()];
    await a.set("two", "P0");
    await b.run(["list"]);
    s3.mode = "down";
    await a.set("two", "MINE");
    s3.mode = "up";
    await b.set("two", "THEIRS");
    const r = await a.run(["push"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("two: not sent, another machine changed it too");
    expect(inS3("two")).toBe("THEIRS");

    expect((await a.run(["pull", "two"])).out).toContain("kept, changed here");
    await a.run(["pull", "two", "--overwrite"]);
    expect((await a.run(["push"])).out).toContain("nothing is waiting");
    // The login as it first was, by its history.
    const first = (await a.run(["history", "two"])).out.split("\t")[0] as string;
    expect((await a.run(["restore", "two", first])).out).toContain("nothing written");
    await a.run(["restore", "two", first, "--yes"]);
    expect(inS3("two")).toBe("P0");
  }, 60_000);

  it("rolls every login back to an old save, and shows it first", async () => {
    const a = mac();
    await a.set("three", "GOOD");
    const good = kept[0]?.id as string;
    await a.set("three", "BAD");
    expect((await a.run(["rollback"])).out).toContain(`${good}\t`);
    expect((await a.run(["rollback", good])).out).toMatch(
      /three: password.*[\s\S]*nothing written/,
    );
    expect(inS3("three")).toBe("BAD");
    await a.run(["rollback", good, "--yes"]);
    expect(inS3("three")).toBe("GOOD");
  }, 60_000);

  it("moves a role in one save", async () => {
    const a = mac();
    await a.set("site", "A", "a@x.co");
    await a.set("site@b", "B", "b@x.co");
    const before = doc().version as number;
    const r = await a.run(["role", "site", "main", "b@x.co"]);
    expect(r.code).toBe(0);
    expect(doc().version).toBe(before + 1);
    expect(doc().logins.site).toBeUndefined();
    expect(doc().logins["site@a@x.co"].cred.password).toBe("A");
    expect(doc().logins["site@b"].cred.roles).toContain("main");
  }, 60_000);

  it("S3 that never answers: a read (3 s limit) and a write (10 s limit) both end, from here", async () => {
    const a = mac();
    await a.set("four", "P1");
    const quick = (await a.run(["list"])).ms;
    s3.mode = "hang";
    const read = await a.run(["list"]);
    const write = await a.set("four", "P2");
    s3.mode = "up";
    expect(read.out).toContain("four");
    // loose: a busy machine adds to both; without the limits they never end
    expect(read.ms - quick).toBeLessThan(9_000);
    expect(write.out).toContain("four: kept here, not yet in S3");
    expect(write.ms - quick).toBeLessThan(18_000);
    await a.run(["push"]);
    expect(inS3("four")).toBe("P2");
  }, 60_000);

  it("the bucket is gone: init puts the copy of this Mac back", async () => {
    const a = mac();
    await a.set("five", "P1");
    const was = doc();
    kept.length = 0;
    expect((await a.run(["init"])).out).toContain("from the copy here");
    expect(doc().logins).toEqual(was.logins);
    expect(doc().history).toEqual(was.history);
    expect(doc().version).toBe(was.version + 1);
  }, 60_000);
});
