import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { loadSettings } from "../src/app/config.js";
import { credentialsFor } from "../src/app/services-state.js";

afterEach(() => vi.unstubAllEnvs());

it("with no shared store the process env is the login (a Secret in a container)", async () => {
  const credentialsFile = join(mkdtempSync(join(tmpdir(), "ab-first-")), "credentials.json");
  const sites = { one: { username: "u@x.co", password: "NEW" } };
  writeFileSync(credentialsFile, JSON.stringify({ sites }));
  vi.stubEnv("AUTOBROWSE_CRED_ONE_USERNAME", "u@x.co");
  vi.stubEnv("AUTOBROWSE_CRED_ONE_PASSWORD", "OLD");
  const settings = { ...loadSettings({}), credentialsFile, credentialsShared: "off" as const };
  const store = credentialsFor({ ...settings, credentialsCipher: "none" }, { armed: false });
  expect((await store.get("one"))?.password).toBe("OLD");
});
