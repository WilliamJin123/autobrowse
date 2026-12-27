import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { loadSettings } from "../src/app/config.js";
import { credentialsFor } from "../src/app/services-state.js";

afterEach(() => vi.unstubAllEnvs());

/** The password read on this machine, when its file has NEW and the process env an older OLD. */
async function passwordWith(credentialsShared: "ssm" | "off") {
  const credentialsFile = join(mkdtempSync(join(tmpdir(), "ab-first-")), "credentials.json");
  const sites = { one: { username: "u@x.co", password: "NEW" } };
  writeFileSync(credentialsFile, JSON.stringify({ sites }));
  vi.stubEnv("AUTOBROWSE_CRED_ONE_USERNAME", "u@x.co");
  vi.stubEnv("AUTOBROWSE_CRED_ONE_PASSWORD", "OLD");
  const settings = { ...loadSettings({}), credentialsFile, credentialsShared };
  const store = credentialsFor(
    { ...settings, credentialsCipher: "none" },
    { armed: false, shared: false },
  );
  return (await store.get("one"))?.password;
}

it("this machine's copy of a login wins over an old one in the process env", async () => {
  expect(await passwordWith("ssm")).toBe("NEW");
});

it("with no shared store the process env is the login (a Secret in a container)", async () => {
  expect(await passwordWith("off")).toBe("OLD");
});
