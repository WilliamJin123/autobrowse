#!/usr/bin/env node
/**
 * `autobrowse`: read the owner, load the files behind the command word (`cli-table.ts`),
 * run it, and say why when it fails.
 */
import { Command } from "commander";
import { filesFor } from "./cli-table.js";
import { helpJson, tidyHelp } from "./help.js";
import { localOnUse } from "./local-on-use.js";
import { boot, ownerFromArgv } from "./owner.js";
import { autobrowseVersion } from "./version.js";

// `--owner` picks whose env, files and names load, so it is read before anything else.
const argvOwner = ownerFromArgv(process.argv);
if (argvOwner === "") {
  console.error("--owner needs a name");
  process.exit(2);
}
// not a program option: commander would take `--version` from the subcommands that have their own
if (process.argv[2] === "--version" || process.argv[2] === "-V") {
  console.log(autobrowseVersion());
  process.exit(0);
}
if (argvOwner) process.env.AUTOBROWSE_OWNER = argvOwner;
const { settings } = boot();
const files = filesFor(process.argv.slice(2));
if (files.some((f) => f.logins !== false))
  (await import("./services-logins.js")).loadDataLogins(settings);
const local = localOnUse(settings);

const program = new Command("autobrowse")
  .showHelpAfterError()
  .option(
    "--owner <name>",
    "whose accounts, files and workers; default AUTOBROWSE_OWNER, else wren",
  )
  .hook("preAction", () => {
    // The early read and commander's must agree: a value that only looked like the flag must not switch owners.
    const { owner } = program.opts<{ owner?: string }>();
    if (owner !== argvOwner)
      throw new Error(
        `--owner: read as ${argvOwner ?? "unset"} early, ${owner ?? "unset"} by the parser; pass it once, as its own flag`,
      );
  });

// One at a time: files that share a group (`stats`) add to it in the table's order.
for (const f of files) await f.add({ program, settings, local });

tidyHelp(program);
const asJson = helpJson(program, process.argv.slice(2));
if (asJson) {
  console.log(JSON.stringify(asJson));
  process.exit(0);
}
program
  .hook("postAction", async () => {
    await local.closeBrowsers();
  })
  .parseAsync()
  .catch(async (err: unknown) => {
    await local.closeBrowsers();
    // Name the command that failed, so a bare exit code always says why.
    const command = process.argv
      .slice(2)
      .filter((a) => !a.startsWith("-"))
      .slice(0, 2)
      .join(" ");
    const why = err instanceof Error ? err.message : String(err);
    console.error(`autobrowse ${command} failed: ${why}`);
    if (process.env.AUTOBROWSE_DEBUG && err instanceof Error) console.error(err.stack);
    else console.error("(rerun with AUTOBROWSE_DEBUG=1 for the stack)");
    // Loaded here: the mapper pulls in the browser modules, which a CLI boot skips.
    const { errorOf, exitCodeOf } = await import("../errors.js");
    const e = errorOf(err);
    // stdout: one JSON line an agent branches on (`code`), the same shape the HTTP API answers.
    console.log(JSON.stringify({ ok: false, error: e }));
    process.exitCode = exitCodeOf(e);
  });
