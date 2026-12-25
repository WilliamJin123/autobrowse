/** Steer a run on the worker: answer its gates, pause, play and reset it, read its status, list runs. */
import type { Command } from "commander";
import type { GateName } from "../engine/effects.js";
import { cursorOf } from "../engine/rows.js";
import { summarize } from "../engine/run.js";
import { accent, bad, columns, dim, good, warn } from "../style.js";
import { clientFor, patientFor } from "./client.js";
import type { Settings } from "./config.js";

export function registerSteerCommands(program: Command, settings: Settings): void {
  const api = clientFor(settings);
  const patient = patientFor(settings);

  for (const verb of ["approve", "reject"] as const) {
    program
      .command(`${verb} <workflow> <key> <gate>`)
      .option("--note <text>")
      .action(async (workflow: string, key: string, gate: GateName, o: { note?: string }) => {
        const g = await patient(
          api.run(workflow, key)[verb]({ name: gate, ...(o.note ? { note: o.note } : {}) }),
        );
        console.log(`${verb}d ${g.name} at ${g.step} (opened ${g.openedAt})`);
      });
  }

  for (const verb of ["pause", "play", "reset"] as const) {
    program.command(`${verb} <workflow> <key>`).action(async (workflow: string, key: string) => {
      await patient(api.run(workflow, key)[verb]());
      console.log(`${verb} ${workflow}/${key}`);
    });
  }

  program.command("status <workflow> <key>").action(async (workflow: string, key: string) => {
    const s = await patient(api.run(workflow, key).status());
    if (s.paused) console.log("PAUSED");
    if (s.gate) {
      console.log(
        `GATE ${s.gate.name} at ${s.gate.step} since ${s.gate.openedAt}: ${s.gate.prompt}`,
      );
      if (s.gate.screenshot) console.log(`  screenshot ${s.gate.screenshot}`);
      if (s.gate.trace) console.log(`  trace      npx playwright show-trace ${s.gate.trace}`);
    }
    console.log(s.outcome ? summarize(s.outcome) : "no run yet");
  });

  program
    .command("runs")
    .description("Runs the registry knows, newest first")
    .option("--limit <n>", "how many", "100")
    .option(
      "--before <cursor>",
      "the next page: the cursor the last line printed (a bare updatedAt works too)",
    )
    .action(async (opts: { limit: string; before?: string }) => {
      const q = {
        limit: Number(opts.limit) || 100,
        ...(opts.before ? { before: opts.before } : {}),
      };
      const rows = await patient(api.registry().list(q));
      const paint = (st: string) =>
        (st === "done"
          ? good
          : st === "failed" || st === "rejected"
            ? bad
            : st === "running"
              ? accent
              : warn)(st);
      for (const line of columns(
        rows.map((r) => [
          paint(r.status),
          `${r.workflow}/${r.key}`,
          r.gate ? warn(`gate ${r.gate}`) : (r.lastStep ?? ""),
          dim(r.updatedAt),
        ]),
      ))
        console.log(line);
      const last = rows.at(-1);
      if (last && rows.length === q.limit) console.log(`next: --before ${cursorOf(last)}`);
    });
}
