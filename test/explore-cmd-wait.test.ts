import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain JS, no types
import { postCmd, tokenFileFor } from "../bin/explore-cmd.mjs";
import { longPost } from "../src/explore/wire.js";

// fetch gives up on headers after 300 s whatever its signal says: shortened here to 500 ms.
const before = getGlobalDispatcher();
let server: Server;
let port = 0;

beforeAll(async () => {
  setGlobalDispatcher(new Agent({ headersTimeout: 500 }));
  server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", (c) => (body += c));
    req.on("end", () =>
      setTimeout(() => res.end(`${req.headers.authorization} ${req.url} ${body}`), 2_000),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  mkdirSync(dirname(tokenFileFor(port)), { recursive: true });
  writeFileSync(tokenFileFor(port), "tok\n");
});

afterAll(() => {
  setGlobalDispatcher(before);
  rmSync(tokenFileFor(port), { force: true });
  server.close();
});

describe("a command the server holds", () => {
  it("gets its answer from `cmd`, past fetch's header limit", async () => {
    expect(await postCmd(port, { cmd: "url" })).toEqual({
      ok: true,
      body: 'Bearer tok /?wait=1 {"cmd":"url"}',
    });
  }, 15_000);

  it("takes the port as --port=N too", async () => {
    const bin = fileURLToPath(new URL("../bin/explore-cmd.mjs", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [
      bin,
      `--port=${port}`,
      '{"cmd":"url"}',
    ]);
    expect(stdout).toContain('{"cmd":"url"}');
  }, 15_000);

  it("is given up on only at the limit asked for", async () => {
    const url = `http://127.0.0.1:${port}/`;
    await expect(longPost(url, {}, "x", 200)).rejects.toThrow(/timeout|abort/i);
  });
});
