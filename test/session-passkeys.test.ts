import { canaryCredential, canaryStore, memoryCredentials } from "credvault";
import { describe, expect, it } from "vitest";
import { sessionPasskeys } from "../src/auth/session-passkeys.js";

const key = (rpId: string, id: string) => ({
  rpId,
  credentialId: id,
  privateKey: "k",
  signCount: 0,
  isResidentCredential: true,
});
const cred = (passkeys: ReturnType<typeof key>[]) => ({
  username: "u@example.com",
  password: "x",
  recoveryCodes: [],
  passkeys,
});

describe("sessionPasskeys", () => {
  it("loads every stored passkey, once each", async () => {
    const local = memoryCredentials({
      npm: cred([key("npmjs.com", "n1")]),
      "google@wren": cred([key("google.com", "g1")]),
      google: cred([key("google.com", "g2"), key("google.com", "g1")]),
      x: cred([key("x.com", "x1")]),
    });
    const ids = (await sessionPasskeys(local, "npm", local)).map((p) => p.credentialId);
    expect(ids.sort()).toEqual(["g1", "g2", "n1", "x1"]);
  });

  it("reads the own key from the shared store, so a fresh key wins over the file copy", async () => {
    const shared = memoryCredentials({ npm: cred([key("npmjs.com", "n2")]) });
    const local = memoryCredentials({ npm: cred([key("npmjs.com", "n1")]) });
    expect((await sessionPasskeys(shared, "npm", local)).map((p) => p.credentialId)).toEqual([
      "n2",
    ]);
  });

  it("gives a site with no login of its own the other keys (a Google popup)", async () => {
    const local = memoryCredentials({ "google@wren": cred([key("google.com", "g1")]) });
    expect((await sessionPasskeys(local, "instantly", local)).map((p) => p.credentialId)).toEqual([
      "g1",
    ]);
  });

  it("never trips a canary: the scan reads the unarmed copy", async () => {
    const inner = memoryCredentials({
      google: cred([key("google.com", "g1")]),
      bank: canaryCredential("ops@example.com"),
    });
    let tripped = 0;
    const armed = canaryStore(inner, { notify: async () => void tripped++ });
    const ids = (await sessionPasskeys(armed, "google", inner)).map((p) => p.credentialId);
    expect(ids).toEqual(["g1"]);
    expect(tripped).toBe(0);
  });
});
