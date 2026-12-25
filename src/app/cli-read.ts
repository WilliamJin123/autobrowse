/**
 * The open web, lean enough for an agent to call per lead: `read` a page, `search`. Exa's keys
 * come from the vault (`creds key`), then the env names; other keys from the environment, then
 * the env store. A backend without one is skipped. `search --account exa@label` runs on that key alone.
 */
import type { Command } from "commander";
import { keyCall, reachEnv } from "../reach/key-source.js";
import { READ_ORDER, readPage, SEARCH_ORDER, search } from "../reach/web.js";
import type { Settings } from "./config.js";
import { envStoreFor, keysDepFor, spentKeysFor } from "./services-keys.js";

const order = (via: string | undefined) => via?.split(",").map((v) => v.trim());

export function registerReadCommands(program: Command, settings: Settings): void {
  const env = reachEnv(() => envStoreFor(settings));
  program
    .command("read <url>")
    .description(`One page as plain text; backends in order: ${READ_ORDER.join(", ")}`)
    .option("--max <chars>", "cut the text here", "20000")
    .option("--via <backends>", "backends to try, in order (comma list)")
    .option("--json", "the page as JSON")
    .action(async (url: string, o: { max: string; via?: string; json?: boolean }) => {
      const via = order(o.via);
      const p = await readPage(
        url,
        { env },
        { max: Number(o.max) || 20_000, ...(via ? { order: via } : {}) },
      );
      if (o.json) return console.log(JSON.stringify(p));
      console.log(`# ${p.title ?? p.url}\n${p.url} (via ${p.via})\n\n${p.text}`);
      if (p.cut) console.log(`\n[${p.cut} more characters: --max]`);
    });
  program
    .command("search <query...>")
    .description(`Web search; backends in order: ${SEARCH_ORDER.join(", ")}`)
    .option("-n <count>", "how many results", "10")
    .option("--via <backends>", "backends to try, in order (comma list)")
    .option(
      "--account <vendor@label>",
      "run on this key only (exa@label); no other backend answers",
    )
    .option("--json", "the results as JSON")
    .action(
      async (words: string[], o: { n: string; via?: string; account?: string; json?: boolean }) => {
        const via = order(o.via);
        const keys = keysDepFor(settings);
        const r = await search(
          words.join(" "),
          {
            env,
            spent: spentKeysFor(settings),
            keys: keys.source,
            call: keyCall(keys, {
              by: "search",
              reason: "autobrowse search",
              ...(o.account ? { account: o.account } : {}),
            }),
          },
          { n: Number(o.n) || 10, ...(via ? { order: via } : {}) },
        );
        if (o.json) return console.log(JSON.stringify(r));
        console.log(`via ${r.via}`);
        r.hits.forEach((h, i) => {
          console.log(`${i + 1}. ${h.title}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ""}`);
        });
      },
    );
}
