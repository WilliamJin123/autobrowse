import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { describe, expect, it } from "vitest";
import { registerJobCommands } from "../src/app/cli-jobs.js";
import { loadSettings } from "../src/app/config.js";

// A runner of its own: a bad value that got through would be queued here, not on the Mac's.
const dir = mkdtempSync(join(tmpdir(), "job-delay-"));
const settings = {
  ...loadSettings({ RESTATE_INGRESS_URL: "http://127.0.0.1:1" }),
  runnerFile: join(dir, "runner.sqlite"),
  jobsFile: join(dir, "jobs.jsonl"),
};

describe("job start --delay", () => {
  // NaN read as no delay: the send meant for later went at once.
  it("refuses what is not seconds before anything is sent", async () => {
    for (const bad of ["10m", "1h", "-60", "soon", ""]) {
      const program = new Command().exitOverride();
      registerJobCommands(program, settings);
      const run = program.parseAsync(["job", "start", "mail", "send", "{}", "--delay", bad], {
        from: "user",
      });
      await expect(run).rejects.toThrow("--delay: want seconds");
    }
  });
});
