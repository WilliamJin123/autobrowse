import {
  type LocalLogins,
  memoryCredentials,
  memoryLoginRemote,
  vaultCredentials,
} from "credvault";
import { describe, expect, it } from "vitest";
import { keepSignInVia, signInChoices, signsInVia } from "../src/auth/sign-in-via.js";

const google = { username: "ops@example.com", password: "x", recoveryCodes: [] };

describe("keepSignInVia", () => {
  it("a site with no login signs in via the provider as the account whose passkey signed", async () => {
    const store = memoryCredentials({ "google@ops": google });
    expect(await keepSignInVia(store, "instantly", "google@ops")).toContain(
      "instantly signs in via google as ops@example.com",
    );
    expect(await store.get("instantly")).toMatchObject({
      username: "ops@example.com",
      via: "google",
    });
  });

  it("never overwrites a site's own login", async () => {
    const own = { username: "me@example.com", password: "y", recoveryCodes: [] };
    const store = memoryCredentials({ "google@ops": google, instantly: own });
    expect(await keepSignInVia(store, "instantly", "google@ops")).toBeNull();
    expect(await store.get("instantly")).toMatchObject({ password: "y" });
    expect((await store.get("instantly"))?.via).toBeUndefined();
  });

  it("skips the provider's own sessions and keys that are no provider's", async () => {
    const store = memoryCredentials({ "google@ops": google, npm: google });
    expect(await keepSignInVia(store, "google", "google@ops")).toBeNull();
    expect(await keepSignInVia(store, "google@ops", "google@ops")).toBeNull();
    expect(await keepSignInVia(store, "instantly", "npm")).toBeNull();
    expect(await store.get("instantly")).toBeNull();
  });

  it("writes nothing when the site's read fails", async () => {
    const inner = memoryCredentials({ "google@ops": google });
    const store = {
      get: (k: string) => (k === "instantly" ? Promise.reject(new Error("ssm")) : inner.get(k)),
      put: inner.put.bind(inner),
    };
    expect(await keepSignInVia(store, "instantly", "google@ops")).toBeNull();
    expect(await inner.get("instantly")).toBeNull();
  });
});

describe("signsInVia", () => {
  const machine = (remote: ReturnType<typeof memoryLoginRemote>, errors: unknown[] = []) => {
    let now: LocalLogins = { format: 1, etag: null, doc: null, log: [], localOnly: {} };
    const file = {
      load: () => now,
      change: async (next: (l: LocalLogins) => LocalLogins) => {
        now = next(now);
        return now;
      },
    };
    return vaultCredentials({
      file,
      remote,
      machine: "m",
      onSharedError: (_site, err) => errors.push(err),
    });
  };

  it("a password stays, and the provider is the second way in; without one the old login goes", () => {
    const had = { username: "me", password: "p", recoveryCodes: [], passkeys: [], roles: ["alt"] };
    const o = { via: "google" as const, address: "g@x.io" };
    expect(signsInVia(had, o)).toEqual({ ...had, via: "google", codesInbox: "g@x.io" });
    const { password: _p, ...none } = had;
    expect(JSON.parse(JSON.stringify(signsInVia(none, o)))).toEqual({
      username: "g@x.io",
      via: "google",
    });
    expect(signsInVia(null, o)).toEqual({ username: "g@x.io", via: "google" });
  });

  it("a password another machine stored since the read is not written over", async () => {
    for (const first of [null, { username: "g@x.io", via: "apple" as const }]) {
      const remote = memoryLoginRemote();
      const said: unknown[] = [];
      const [a, b] = [machine(remote, said), machine(remote)];
      await a.init({ logins: first ? { s: first } : {} });
      const had = await a.get("s");
      await b.put("s", { ...(await b.get("s")), username: "g@x.io", password: "new" });
      await a
        .put("s", signsInVia(had, { via: "google", address: "g@x.io" }))
        .catch((err) => said.push(err));
      // Onto a login made meanwhile: a refusal or a clash, never silent.
      if (!first) expect(said).toHaveLength(1);
      expect((await machine(remote).get("s"))?.password).toBe("new");
    }
  });
});

describe("signInChoices", () => {
  const providers = [
    { site: "google" as const, host: /accounts\.google\.com/ },
    { site: "github" as const, host: /github\.com\/login/ },
  ];
  const at = "https://accounts.google.com/v3/signin/challenge/pwd";
  const store = memoryCredentials({
    google: { username: "Me@example.com", password: "a", recoveryCodes: [] },
    "google@ops": google,
    instantly: { username: "ops@example.com", via: "google", recoveryCodes: [] },
    github: { username: "gh", password: "d", recoveryCodes: [] },
  });

  it("lists the provider's accounts, names only, the session's own first", async () => {
    const got = await signInChoices(providers, store, "google@ops", at);
    expect(got).toEqual({
      provider: "google",
      accounts: [
        { key: "google@ops", user: "ops@example.com", own: true },
        { key: "google", user: "Me@example.com" },
      ],
    });
    expect(JSON.stringify(got)).not.toMatch(/password/);
  });

  it("puts first the account a site signs in via", async () => {
    const got = await signInChoices(providers, store, "instantly", at);
    expect(got?.accounts[0]).toEqual({ key: "google@ops", user: "ops@example.com", own: true });
  });

  it("is null off a provider's pages, or with no account stored", async () => {
    expect(await signInChoices(providers, store, "google", "https://mail.google.com/")).toBeNull();
    expect(await signInChoices(providers, memoryCredentials({}), "google", at)).toBeNull();
  });
});
