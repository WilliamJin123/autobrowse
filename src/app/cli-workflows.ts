/** What this worker can run, and running it: `workflows`, `tools`, `facets`, `sites`, `probe`, `run`, `worker`, `try`. */
import type { Command } from "commander";
import { recorded } from "../engine/leg.js";
import { expandHome } from "../google/auth.js";
import { ownerKeys } from "../owner.js";
import { accent, bad, bold, columns, dim, good, warn } from "../style.js";
import { filePlans, withDefaults } from "../workflows/plans.js";
import { type LocalBackend, proofsOf, workflowsOf } from "./backend.js";
import { readJson } from "./cli-json.js";
import { clientFor, patientFor } from "./client.js";
import type { Settings } from "./config.js";
import { awsFor } from "./owner.js";
import {
  domainDepsFor,
  inboxActivityDepsFor,
  inboxFleetDepsFor,
  keyKeeperFor,
  LOCAL_WORKFLOWS,
  sinkFor,
  WORKFLOWS,
  workspaceInboxDepsFor,
} from "./services.js";
import { stepLines } from "./step-lines.js";

export function registerWorkflowCommands(
  program: Command,
  settings: Settings,
  local: LocalBackend,
): void {
  const api = clientFor(settings);
  const patient = patientFor(settings);
  /** Saved default plans: every start here merges one under what --plan gives. */
  const plans = filePlans(settings.plansDir);

  program
    .command("workflows [name] [flow]")
    .description(
      "What this worker can run; with a name, its steps and the inputs its plan takes (`!` = irreversible); `workflows add <flow>` installs one from the shared registry",
    )
    .option("--force", "add: replace a flow already here")
    .option(
      "--template",
      "print a plan to fill in and pass back as `run <name> <key> --plan file.json`",
    )
    .action(
      async (
        name: string | undefined,
        flow: string | undefined,
        o: { template?: boolean; force?: boolean },
      ) => {
        if (name === "add") {
          const { addFlow, REGISTRY } = await import("../workflows/registry.js");
          const { COMPILED_DIR, COMPILED_LIB, linkOnce } = await import("../workflows/roots.js");
          if (!flow) throw new Error(`workflows add <flow>: a name from github.com/${REGISTRY}`);
          const files = await addFlow(flow, {
            root: COMPILED_DIR,
            lib: COMPILED_LIB,
            force: !!o.force,
          });
          await linkOnce();
          return console.log(
            `added ${flow} (${files.join(", ")}); see \`autobrowse workflows ${flow}\``,
          );
        }
        const { backend } = await local();
        const [workflows, proofs] = await Promise.all([workflowsOf(backend), proofsOf(backend)]);
        const { isProven } = await import("../workflows/proof.js");
        if (name) {
          const { inputLines, inputsOf, templateOf } = await import("../engine/inputs.js");
          const w = workflows.find((x) => x.name === name);
          if (!w) throw new Error(`no workflow ${name}; see \`autobrowse workflows\``);
          if (o.template) return console.log(JSON.stringify(templateOf(w.plan), null, 2));
          console.log(`${bold(w.name)}  ${w.description}`);
          console.log(
            `${bold("steps")}   ${w.steps.map((s) => (s.irreversible ? warn(`${s.name}!`) : s.name)).join(dim(" → "))}`,
          );
          console.log(bold("inputs"));
          const saved = await plans.get(name);
          const fields = inputsOf(w.plan).map((f) =>
            f.name in saved ? { ...f, required: false, default: saved[f.name] } : f,
          );
          for (const line of inputLines(fields)) console.log(line);
          if (Object.keys(saved).length) console.log(dim(`  saved defaults: ${plans.path(name)}`));
          return;
        }
        // One line each: name, how far it is proven, what it does. Steps and inputs: `workflows <name>`.
        const state = (name: string) => {
          const proof = proofs[name];
          if (proof)
            return isProven(proof)
              ? good(`proven ${proof.at.slice(0, 10)}`)
              : bad(proof.status === "done" ? "proof off its fixture" : `proof ${proof.status}`);
          return name in proofs ? warn("draft") : "hand-written";
        };
        for (const line of columns(
          workflows.map((w) => [accent(w.name), state(w.name), w.description]),
        ))
          console.log(line);
        console.log(dim("\nautobrowse workflows <name>: its steps and inputs"));
      },
    );

  program
    .command("tools [site]")
    .description(
      "The toolkit: every workflow and leg, by site (`(any)`: multi-site, run with `run`), with the routes that call it and its proof; a site's walks after. No site: each site and its count; `--find`: a fuzzy search",
    )
    .option("--find <words>", "search names, aims, sites, steps and inputs")
    .option("--json", "the rows as JSON")
    .action(async (site: string | undefined, o: { find?: string; json?: boolean }) => {
      const { find, findable, sitesTree, toolsOf } = await import("../workflows/toolkit.js");
      const { legName } = await import("../engine/leg.js");
      const { SITES } = await import("../sites/index.js");
      const { isProven, proofLine } = await import("../workflows/proof.js");
      const { backend } = await local();
      const [workflows, proofs] = await Promise.all([workflowsOf(backend), proofsOf(backend)]);
      const tools = toolsOf(workflows);
      // Each tool's callers: the official-API routes whose browser leg it is.
      const callers = new Map<string, string[]>();
      for (const s of SITES)
        for (const r of s.routes) {
          if (!r.browser) continue;
          const [legSite = "", name = ""] = "flow" in r.browser ? r.browser.flow.split("/") : [];
          const leg = "flow" in r.browser ? legName({ site: legSite, name }) : r.browser.workflow;
          callers.set(leg, [...(callers.get(leg) ?? []), `${r.method} ${s.site}${r.path}`]);
        }
      const via = (name: string) => {
        const c = callers.get(name) ?? [];
        return c.length > 2 ? `${c.slice(0, 2).join(", ")} +${c.length - 2} more` : c.join(", ");
      };
      const proofOf = (name: string) => {
        const proof = proofs[name];
        if (proof) return isProven(proof) ? good(proofLine(proof)) : bad(proofLine(proof));
        return name in proofs ? warn("draft, never run") : "";
      };
      if (!site && !o.find) {
        const tree = sitesTree(tools);
        if (o.json) return console.log(JSON.stringify(tree));
        for (const line of columns(tree.map((t) => [accent(t.site), String(t.tools)])))
          console.log(line);
        return console.log(dim("\nautobrowse tools <site>: its workflows; workflows <name>: one"));
      }
      const rows = o.find
        ? find(tools.filter((t) => !site || t.site === site).map(findable), o.find)
        : tools.filter((t) => t.site === site);
      const { listWalks } = await import("../walks/spec.js");
      const { walksDirFor } = await import("./services.js");
      const walks = site ? listWalks(walksDirFor(settings)).filter((w) => w.site === site) : [];
      if (o.json)
        return console.log(
          JSON.stringify(
            rows.map(({ name, site, aim, inputs, steps }) => ({
              name,
              site,
              aim,
              inputs,
              steps,
              routes: callers.get(name) ?? [],
            })),
          ),
        );
      if (!rows.length && !walks.length)
        return console.log(dim("none; `autobrowse tools` lists the sites"));
      for (const line of columns(
        rows.map((t) => [
          `${t.irreversible ? warn("!") : " "} ${accent(t.name)}`,
          t.inputs ? dim(t.inputs) : "",
          t.aim,
          [proofOf(t.name), dim(via(t.name))].filter(Boolean).join("  "),
        ]),
      ))
        console.log(line);
      if (!walks.length) return;
      console.log(`\n${bold("walks, built from runs")} ${dim(`(${walks.length})`)}`);
      for (const line of columns(
        walks.map((w) => [
          `${w.irreversible ? warn("!") : " "} ${w.site}/walk-${w.name}`,
          `${w.screens} screens from ${w.runs} runs`,
          dim(
            `${w.goal.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>").slice(0, 60)}${w.mod ? `  (mod ${w.mod})` : ""}`,
          ),
        ]),
      ))
        console.log(line);
    });

  program
    .command("facets")
    .description(
      "Each search surface's own sort and filters: names, the UI's labels, values, how applied (url, api, ui)",
    )
    .argument("[site]", "one site")
    .option("--json", "the sets as JSON")
    .action(async (site: string | undefined, o: { json?: boolean }) => {
      const { catalogOf } = await import("../sites/facets/core.js");
      const { FACET_SETS } = await import("../sites/facets/sets.js");
      const sets = FACET_SETS.filter((s) => !site || s.site === site).map(catalogOf);
      if (o.json) return console.log(JSON.stringify(sets));
      for (const s of sets) {
        console.log(`\n${bold(`${s.site} ${s.label}`)} ${dim(s.routes.join(", "))}`);
        for (const line of columns(
          s.facets.map((f) => [
            f.name,
            `${f.label} ${dim(`(${f.kind}, ${f.via})`)}`,
            f.values
              ? f.values.map((v) => (v.value === f.default ? `${v.value}*` : v.value)).join(" ")
              : (f.ids?.of ?? ""),
          ]),
        ))
          console.log(line);
        const presets = Object.keys(s.presets);
        if (presets.length) console.log(dim(`presets: ${presets.join(" ")}`));
      }
    });

  const sitesCmd = program
    .command("sites")
    .description(
      "Supported sites: sign-in known, API routes, workflows; `--find` searches them by name",
    )
    .option("--find <words>", "fuzzy search over the site names")
    .option("--json", "the rows as JSON")
    .action(async (o: { find?: string; json?: boolean }) => {
      const { SITE_LOGINS } = await import("../auth/sites.js");
      const { SITES } = await import("../sites/index.js");
      const { find, toolsOf } = await import("../workflows/toolkit.js");
      const tools = toolsOf(await workflowsOf((await local()).backend));
      const names = new Set([
        ...SITE_LOGINS.map((l) => l.site),
        ...SITES.map((s) => s.site),
        ...tools.flatMap((t) => (t.site ? [t.site] : [])),
      ]);
      let rows = [...names].sort().map((site) => ({
        name: site,
        site,
        aim: "",
        signIn: SITE_LOGINS.some((l) => l.site === site),
        routes: SITES.find((s) => s.site === site)?.routes.length ?? 0,
        workflows: tools.filter((t) => t.site === site).length,
      }));
      if (o.find) rows = find(rows, o.find, 20);
      if (o.json) return console.log(JSON.stringify(rows.map(({ name: _, aim: __, ...r }) => r)));
      for (const line of columns(
        rows.map((r) => [
          accent(r.site),
          r.signIn ? good("sign-in") : dim("no sign-in"),
          `${r.routes} routes`,
          `${r.workflows} workflows`,
        ]),
      ))
        console.log(line);
    });

  sitesCmd
    .command("upstream")
    .description(
      "Ported routes whose OpenCLI file changed since its sha; `--task` opens one task per file (weekly on the worker)",
    )
    .option("--task", "open a backlog task per changed file, once per upstream change")
    .action(async (o: { task?: boolean }) => {
      const { SITES } = await import("../sites/index.js");
      const { portedOf, taskChanges, upstreamChanges } = await import("../sites/upstream.js");
      const ported = portedOf(SITES);
      const changed = await upstreamChanges(ported);
      const tasks = o.task ? await taskChanges(changed) : [];
      console.log(
        JSON.stringify({ ported: ported.length, changed, ...(o.task ? { tasks } : {}) }, null, 2),
      );
    });

  program
    .command("probe")
    .description(
      "Prove what still works: each site's who-am-I call and a re-proof of each workflow with a .plan.json (weekly on the worker); rows go to `success`",
    )
    .option("--sites", "the site checks only")
    .option("--workflows", "the re-proofs only")
    .option("--json", "the rows as JSON")
    .action(async (o: { sites?: boolean; workflows?: boolean; json?: boolean }) => {
      const { COMPILED_DIR } = await import("../workflows/roots.js");
      const { probesDirFor, runProbe } = await import("./services.js");
      const { latestProbes, probeLines } = await import("../runs/probes.js");
      const { backend } = await local();
      const both = !o.sites && !o.workflows;
      const rows = await runProbe({
        dir: probesDirFor(settings),
        root: COMPILED_DIR,
        ...((both || o.sites) && backend.sites ? { sites: backend.sites } : {}),
        ...((both || o.workflows) && backend.prove ? { prove: backend.prove.bind(backend) } : {}),
      });
      if (o.json) console.log(JSON.stringify(rows, null, 2));
      else for (const line of probeLines(latestProbes(rows))) console.log(line);
      if (rows.some((r) => r.state !== "ready" && r.state !== "unchecked")) process.exitCode = 1;
    });

  program
    .command("run <workflow> <key>")
    .description("Start a run from a plan (JSON); omit --plan to resume the stored one")
    .option("--plan <json|file>", "inline JSON, a file path, or - for stdin")
    .option("--dry-run", "plan only; stop before the first irreversible step")
    .action(async (workflow: string, key: string, o: { plan?: string; dryRun?: boolean }) => {
      let plan = o.plan
        ? await withDefaults(plans, workflow, (await readJson(o.plan)) as Record<string, unknown>)
        : null;
      // The run may happen on the box: files the plan names on this machine go with it.
      if (plan && settings.shotsBucket) {
        const { shipPlanFiles, s3InputStore } = await import("../browser/run-files.js");
        const r = await shipPlanFiles(
          plan,
          s3InputStore(settings.shotsBucket, awsFor(settings)),
          ownerKeys(settings.owner).inputs,
        );
        plan = r.plan as Record<string, unknown>;
        for (const f of r.shipped) console.log(`shipped ${f} (the run reads it for a week)`);
      }
      await patient(
        api.run(workflow, key).run(plan ? { ...plan, dryRun: o.dryRun ?? false } : null),
      );
      console.log(
        `${plan ? "started" : "resumed"} ${workflow}/${key}; watch: autobrowse status ${workflow} ${key}`,
      );
    });

  program
    .command("worker")
    .description(
      "Serve the workflows: the engine on RUNNER_FILE, UI and API on UI_PORT (9080); tier 2",
    )
    .action(async () => {
      await import("./main.js");
    });

  program
    .command("try <workflow>")
    .description(
      "Run a workflow in this process, no Restate: real browser, in-memory journal. Gates answer approved unless --ask. The proof a compiled recording works.",
    )
    .option("--plan <json|file>", "inline JSON, a file path, or - for stdin; default {}")
    .option("--dry-run", "plan only; stop before the first irreversible step")
    .option("--ask", "stop at the first gate instead of approving it")
    .option("--headed", "show the browser")
    .option("--prove", "write the outcome as proof.json beside the compiled workflow")
    .option(
      "--overlay",
      "draw the terminal panel and act boxes, over the page and over desktop steps' windows (default: when headed and not filmed; a film gets the rows in its json)",
    )
    .option("--no-overlay", "never draw them")
    .option(
      "--film [dir]",
      "record the run: one mp4 per page (default ~/.config/autobrowse/films/<workflow>-<time>)",
    )
    .action(
      async (
        name: string,
        o: {
          plan?: string;
          dryRun?: boolean;
          ask?: boolean;
          headed?: boolean;
          prove?: boolean;
          overlay?: boolean;
          film?: string | boolean;
        },
      ) => {
        const { compiledDeps } = await import("../workflows/compiled.js");
        const { accountIn, runnerForAccount } = await import("../workflows/compiled-deps.js");
        const { memoryEffects } = await import("../engine/memory.js");
        const { runFlow } = await import("../engine/run.js");
        if (o.film) {
          settings.film = expandHome(
            typeof o.film === "string"
              ? o.film
              : `~/.config/autobrowse/films/${name}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`,
          );
          console.error(`film ${settings.film}`);
        }
        const { backend, parts } = await local({
          headless: o.headed ? false : settings.browserHeadless,
          ...(o.overlay === undefined ? {} : { overlay: o.overlay }),
        });
        const workflow = (await workflowsOf(backend)).find((w) => w.name === name);
        if (!workflow) throw new Error(`unknown workflow ${name}; see: autobrowse workflows`);
        // The domain family's APIs are built here too: its browser legs then sign in from
        // this machine's profiles and IP. bootstrap still wants the worker.
        const handWritten = WORKFLOWS.includes(workflow);
        if (handWritten && !LOCAL_WORKFLOWS.includes(workflow))
          throw new Error(`${name} needs the worker's deps (APIs); run it with: autobrowse run`);
        const raw = await withDefaults(
          plans,
          name,
          o.plan ? ((await readJson(o.plan)) as Record<string, unknown>) : {},
        );
        const plan = workflow.plan.parse({ ...raw, dryRun: o.dryRun ?? false });
        // plan.account: this platform's legs run in that account's profile
        const browser = runnerForAccount(parts.browser, accountIn(raw));
        if (o.prove) {
          // A proof is its own kind of run: gates declined, nothing bought, the outcome kept beside the flow.
          if (!backend.prove) throw new Error("no browser here to prove with");
          const proof = await backend.prove(name, raw);
          for (const line of stepLines(proof.steps)) console.log(line);
          console.log(proof.status);
          for (const miss of proof.expect?.failed ?? []) console.log(`  expect.json: ${miss}`);
          const { isProven } = await import("../workflows/proof.js");
          if (!isProven(proof)) process.exitCode = 1;
          return;
        }
        // desktop steps draw the native overlay on the same switch as the browser's
        const os =
          o.overlay === true || (o.overlay === undefined && o.headed)
            ? (await import("../desktop/overlaid.js")).overlaidDesktop(
                (await import("../desktop/mac.js")).localDesktop(),
                { name },
              )
            : null;
        const out = await runFlow(
          memoryEffects({ sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }).fx,
          workflow as never,
          (workflow.name === "inbox-activity"
            ? inboxActivityDepsFor(settings, browser)
            : workflow.name === "inbox-fleet"
              ? inboxFleetDepsFor(settings)
              : workflow.name === "workspace-inbox"
                ? workspaceInboxDepsFor(settings, browser, parts.sites, sinkFor(settings))
                : handWritten
                  ? domainDepsFor(settings, browser)
                  : compiledDeps(browser, {
                      keys: keyKeeperFor(settings),
                      ...(os ? { desktop: os.desktop } : {}),
                    })) as never,
          plan,
          // A human gate means a person must act first; approving it here reruns the step, forever.
          (g) =>
            o.ask || g.name === "human"
              ? null
              : { approved: true, note: "autobrowse try", at: new Date().toISOString() },
          recorded(),
        ).finally(() => os?.close());
        const steps = Object.entries(out.results).flatMap(([name, r]) =>
          r ? [{ name, ...r }] : [],
        );
        for (const line of stepLines(steps)) console.log(line);
        console.log(out.status);
        if (out.status !== "done") process.exitCode = 1;
      },
    );
}
