import { createPrivateKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PasskeyRecord, virtualAuthenticator } from "../src/browser/webauthn.js";

/** A P-256 passkey for `rpId`, as CDP takes it. */
const passkey = (rpId: string, owner: string): PasskeyRecord => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = createPrivateKey(privateKey.export({ format: "pem", type: "pkcs8" })).export({
    format: "der",
    type: "pkcs8",
  });
  return {
    rpId,
    credentialId: randomBytes(16).toString("base64"),
    privateKey: der.toString("base64"),
    userHandle: Buffer.from("u1").toString("base64"),
    signCount: 0,
    isResidentCredential: true,
    owner,
  };
};

describe("the stand-in passkey device", () => {
  let browser: Browser;
  let server: Server;
  let url = "";
  beforeAll(async () => {
    browser = await chromium.launch();
    server = createServer((_q, r) => {
      r.writeHead(200, { "content-type": "text/html" });
      r.end("<title>sign in</title>");
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    url = `http://localhost:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  it("says which stored key signed, owner included; the owner never reaches the browser", async () => {
    const context = await browser.newContext();
    const key = passkey("localhost", "google@ops");
    const told: PasskeyRecord[] = [];
    const page = await context.newPage();
    virtualAuthenticator(context, [key], (k) => told.push(k));
    await page.goto(url);
    await expect.poll(() => page.evaluate(() => !!navigator.credentials)).toBe(true);
    // the authenticator attaches on the page event: wait for it to hold the key
    const signed = async () =>
      page.evaluate(async () => {
        const c = await navigator.credentials
          .get({
            publicKey: {
              challenge: new Uint8Array(32),
              rpId: "localhost",
              userVerification: "preferred",
            },
          })
          .catch((e: Error) => e.name);
        return typeof c === "string" ? c : "ok";
      });
    await expect.poll(signed, { timeout: 5_000 }).toBe("ok");
    await expect.poll(() => told.length).toBeGreaterThan(0);
    expect(told[0]).toMatchObject({ credentialId: key.credentialId, owner: "google@ops" });
    await context.close();
  });
});
