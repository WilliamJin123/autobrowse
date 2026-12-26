import { Command } from "commander";
import { describe, expect, it } from "vitest";
import type { LocalBackend } from "../src/app/backend.js";
import { registerDesktopCommands } from "../src/app/cli-desktop.js";
import { registerRecordCommands } from "../src/app/cli-record.js";
import { loadSettings } from "../src/app/config.js";

const settings = loadSettings({ RESTATE_INGRESS_URL: "http://localhost:8080" });

/** The command at `path` with its action replaced: parsing alone, no browser or desktop. */
function idleOf(path: string[], add: (program: Command) => void) {
  return async (value: string): Promise<string> => {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
    add(program);
    let at = program;
    for (const name of path) at = at.commands.find((c) => c.name() === name) as Command;
    let got = "";
    at.action(function (this: Command) {
      got = String(this.opts().idle);
    });
    const args = ["site"];
    await program.parseAsync(["node", "autobrowse", ...path, ...args, "--idle", value]);
    return got;
  };
}

const local = undefined as unknown as LocalBackend;

// A NaN idle time never closes the session: its browser stays up for good.
describe.each([
  ["explore", idleOf(["explore"], (p) => registerRecordCommands(p, settings, local))],
  [
    "desktop start",
    idleOf(["desktop", "start"], (p) => registerDesktopCommands(p, "/tmp", settings)),
  ],
])("%s --idle", (_, parse) => {
  it("refuses what is not minutes", async () => {
    for (const bad of ["30m", "1h", "-5", "", "never"])
      await expect(parse(bad)).rejects.toThrow("not minutes");
  });

  it("takes minutes, 0 for never", async () => {
    for (const ok of ["0", "30", "0.5"]) expect(await parse(ok)).toBe(ok);
  });
});
