import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerAuthCommands } from "../src/app/cli-auth.js";
import { loadSettings } from "../src/app/config.js";
import { spendGrantsFor } from "../src/app/services-reach.js";

afterEach(() => vi.restoreAllMocks());

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "grant-"));
  const settings = {
    ...loadSettings({ RESTATE_INGRESS_URL: "http://localhost:8080" }),
    credentialsFile: join(dir, "credentials.json"),
    ledgersDir: dir,
  };
  const program = new Command().exitOverride();
  registerAuthCommands(program, settings, undefined as unknown as never);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const run = (...args: string[]) =>
    program.parseAsync(["node", "autobrowse", "spend", "--note", "said yes", ...args]);
  return { run, grants: () => spendGrantsFor(settings).list(new Date()) };
}

describe("spend --grant", () => {
  // NaN is saved as null, and null means any amount.
  it("refuses a --max that is not a number above 0 and grants nothing", async () => {
    for (const max of ["$50", "1,000", "50usd", "-5", "", "Infinity", "1e999"]) {
      const { run, grants } = setup();
      await expect(run("--grant", "posthog.com", "--max", max)).rejects.toThrow("--max");
      expect(grants()).toEqual([]);
    }
  });

  it("keeps the max it was given", async () => {
    const { run, grants } = setup();
    await run("--grant", "posthog.com", "--max", "50.5");
    expect(grants()).toMatchObject([{ site: "posthog.com", max: 50.5 }]);
  });
});
