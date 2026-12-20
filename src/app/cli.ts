#!/usr/bin/env node
/**
 * `autobrowse`: start a run, answer its gates, pause and play, list runs,
 * log into a site once, record a chore. Every workflow the worker serves
 * gets `run <workflow> <key> --plan file.json`; `domain` has its own flags.
 */
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Command } from "commander";
import { envNameKey } from "../auth/keys.js";
import { cloudflare } from "../clients/cloudflare.js";
import { httpClient } from "../clients/http.js";
import type { GateName } from "../engine/effects.js";
import { recorded, runLeg } from "../engine/leg.js";
import { cursorOf } from "../engine/rows.js";
import { summarize } from "../engine/run.js";
import { expandHome } from "../google/auth.js";
import { legacyForwards } from "../mail/forwards.js";
import { ownerKeys } from "../owner.js";
import { autobrowseVersion } from "../share/version.js";
import { accent, bad, bold, columns, dim, good, warn } from "../style.js";
import { DEFAULT_TLDS, domainIdeas } from "../workflows/domain/ideas.js";
import { type PlanInput, parseInboxSpec } from "../workflows/domain/index.js";
import { filePlans, withDefaults } from "../workflows/plans.js";
import { localBackend, proofsOf, spentKeysFor, workflowsOf } from "./backend.js";
import { registerAccessCommands } from "./cli-access.js";
import { registerAccountsCommands } from "./cli-accounts.js";
import { registerApplyCommand } from "./cli-apply.js";
import { registerAuthCommands } from "./cli-auth.js";
import { registerAuthbridgeCommands } from "./cli-authbridge.js";
import { registerAutotrackCommands } from "./cli-autotrack.js";
import { registerAwsCommands } from "./cli-aws.js";
import { registerCallsCommands } from "./cli-calls.js";
import { registerConnectorsCommands } from "./cli-connectors.js";
import { registerDesktopCommands } from "./cli-desktop.js";
import { registerDoCommands } from "./cli-do.js";
import { registerEnvCommands } from "./cli-env.js";
import { registerEvalsCommands } from "./cli-evals.js";
import { registerFilesCommands } from "./cli-files.js";
import { registerFilmCommand } from "./cli-film.js";
import { group } from "./cli-groups.js";
import { registerJobCommands } from "./cli-jobs.js";
import { readJson } from "./cli-json.js";
import { registerLangfuseCommands } from "./cli-langfuse.js";
import { registerModsCommands } from "./cli-mods.js";
import { registerNeedsCommands } from "./cli-needs.js";
import { registerReachCommands } from "./cli-reach.js";
import { registerRecordCommands } from "./cli-record.js";
import { registerRunsCommands } from "./cli-runs.js";
import { registerSettingsCommands } from "./cli-settings.js";
import { registerShareCommands, sendAfterCommand } from "./cli-share.js";
import { registerShotsCommands } from "./cli-shots.js";
import { registerSiteCommands } from "./cli-site.js";
import { registerSkillsCommands } from "./cli-skills.js";
import { registerTeachCommand } from "./cli-teach.js";
import { registerUnsubscribe } from "./cli-unsubscribe.js";
import { registerWalletCommands } from "./cli-wallet.js";
import {
  registerRepairsCommands,
  registerScreensCommands,
  registerWatchedCommands,
} from "./cli-watched.js";
import { ingress } from "./client.js";
import { helpJson, tidyHelp } from "./help.js";
import { fileDone } from "./needs.js";
import { needsContextFor } from "./owed.js";
import { awsFor, boot, ownerFromArgv } from "./owner.js";
import {
  credentialsFor,
  domainDepsFor,
  egressFor,
  envStoreFor,
  envVersions,
  identitiesFor,
  inboxActivityDepsFor,
  inboxFleetDepsFor,
  keyKeeperFor,
  keyStoreFor,
  keysDepFor,
  LOCAL_WORKFLOWS,
  loadDataLogins,
  shareKnownFor,
  sinkFor,
  siteCallsDirFor,
  WORKFLOWS,
  workspaceInboxDepsFor,
} from "./services.js";
import { settingsPath } from "./settings-file.js";
import { stepLines } from "./step-lines.js";

// `--owner` picks whose env, files and names load, so it is read before anything else.
const argvOwner = ownerFromArgv(process.argv);
if (argvOwner === "") {
  console.error("--owner needs a name");
  process.exit(2);
}
if (argvOwner) process.env.AUTOBROWSE_OWNER = argvOwner;
const { settings } = boot();
void shareKnownFor(settings);
loadDataLogins(settings);
const api = ingress({
  url: settings.restateIngressUrl,
  authToken: settings.restateAuthToken ?? null,
  owner: settings.owner,
  runner: settings.runnerFile,
});

const local = localBackend(settings, api);
/** Saved default plans: every start here merges one under what --plan gives. */
const plans = filePlans(settings.plansDir);

/**
 * A call with no dispatcher behind it waits, silently, until the desk or a
 * worker is up: say so after a while instead of looking hung. The call itself
 * is left to finish (the runner's file holds it).
 */
async function patient<T>(call: PromiseLike<T>, afterMs = 10_000): Promise<T> {
  const note = setTimeout(
    () =>
      console.error(
        `still waiting after ${afterMs / 1000} s: ${settings.runnerFile} holds the call, but nothing runs it (the desk, or start a worker: autobrowse worker)`,
      ),
    afterMs,
  );
  try {
    return await call;
  } finally {
    clearTimeout(note);
  }
}

// not a program option: commander would take `--version` from the subcommands that have their own
if (process.argv[2] === "--version" || process.argv[2] === "-V") {
  console.log(autobrowseVersion());
  process.exit(0);
}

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
        const { addFlow, REGISTRY } = await import("../share/gate.js");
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
      const { backend } = local();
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
    const { backend } = local();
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
    const tools = toolsOf(await workflowsOf(local().backend));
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
    "Ported routes whose OpenCLI file changed since its sha; `--task` opens one task per file (weekly on the desk)",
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
    "Prove what still works: each site's who-am-I call and a re-proof of each workflow with a .plan.json (weekly on the desk); rows go to `success`",
  )
  .option("--sites", "the site checks only")
  .option("--workflows", "the re-proofs only")
  .option("--json", "the rows as JSON")
  .action(async (o: { sites?: boolean; workflows?: boolean; json?: boolean }) => {
    const { COMPILED_DIR } = await import("../workflows/roots.js");
    const { probesDirFor, runProbe } = await import("./services.js");
    const { latestProbes, probeLines } = await import("../runs/probes.js");
    const backend = local().backend;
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
    await patient(api.run(workflow, key).run(plan ? { ...plan, dryRun: o.dryRun ?? false } : null));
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
      const { backend, parts } = local({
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
      const steps = Object.entries(out.results).flatMap(([name, r]) => (r ? [{ name, ...r }] : []));
      for (const line of stepLines(steps)) console.log(line);
      console.log(out.status);
      if (out.status !== "done") process.exitCode = 1;
    },
  );

program
  .command("domain <domain>")
  .description("Provision a domain end to end: buy, DNS, Workspace, inboxes, warmup, roster, loops")
  .requiredOption(
    "--inbox <local:Given:Family...>",
    "inbox as local:Given:Family (repeatable)",
    (v: string, all: string[]) => [...all, v],
    [],
  )
  .option("--niches <list>", "comma list, or all", "all")
  .option("--signature-file <path>", "HTML signature for Gmail send-as")
  .option("--no-buy", "fail instead of buying when the domain is free")
  .option("--no-warmup", "skip warmup enrollment")
  .option("--warmup-like <email>", "copy this Instantly inbox's warmup settings onto each new one")
  .option("--photo-url <url>", "each inbox's profile picture (a GIF stays animated)")
  .option("--no-handoff", "do not touch wren's roster or loops")
  .option(
    "--redirect <url>",
    "then 301 the domain's site to this URL (runs sender-domain = domain + redirect)",
  )
  .option("--dry-run", "plan only; stop before the first irreversible step")
  .action(
    async (
      domain: string,
      o: {
        inbox: string[];
        redirect?: string;
        niches: string;
        signatureFile?: string;
        buy: boolean;
        warmup: boolean;
        warmupLike?: string;
        photoUrl?: string;
        handoff: boolean;
        dryRun?: boolean;
      },
    ) => {
      const plan: PlanInput = {
        domain,
        inboxes: o.inbox.map(parseInboxSpec),
        niches: o.niches === "all" ? "all" : o.niches.split(",").map((s) => s.trim()),
        ...(o.signatureFile ? { signatureHtml: await readFile(o.signatureFile, "utf8") } : {}),
        buy: o.buy,
        warmup: o.warmup,
        ...(o.warmupLike ? { warmupLike: o.warmupLike } : {}),
        ...(o.photoUrl ? { photoUrl: o.photoUrl } : {}),
        handoff: o.handoff,
        dryRun: o.dryRun ?? false,
      };
      const flow = o.redirect ? "sender-domain" : "domain";
      const redirect = o.redirect ? { redirectTo: o.redirect } : {};
      await patient(api.run(flow, domain).run({ ...plan, ...redirect }));
      console.log(`started ${flow}/${domain}; watch: autobrowse status ${flow} ${domain}`);
    },
  );

program
  .command("redirect <domain>")
  .description("301 every URL on a domain (already on Cloudflare) to the main site")
  .requiredOption("--to <url>", "where it lands")
  .action(async (domain: string, o: { to: string }) => {
    await patient(api.run("redirect", domain).run({ domain, redirectTo: o.to }));
    console.log(`started redirect/${domain}; watch: autobrowse status redirect ${domain}`);
  });

group(group(program, "workspace"), "inbox")
  .command("add <address> <first> <last>")
  .description(
    "One Workspace inbox, ready (workflow workspace-inbox): user, password + authenticator stored, signature, photo, Gmail consent, accounts row",
  )
  .option("--consent <sites>", "sites to keep a consent token for, comma list", "gmail")
  .option("--for <purposes>", "its purposes in the accounts list, comma list", "sends")
  .option("--signature-file <path>", "HTML signature for Gmail send-as")
  .option("--photo-url <url>", "its profile picture (a GIF stays animated)")
  .option("--warmup", "enrol it in Instantly warmup")
  .option("--warmup-like <email>", "copy this Instantly inbox's warmup settings onto it")
  .option("--handoff", "put it on wren's roster and start its loops (it starts sending)")
  .option("--niches <list>", "comma list, or all (with --handoff)", "all")
  .option("--activity", "subscribe it to free newsletters and open their confirm links")
  .option("--dry-run", "plan only; stop before the first irreversible step")
  .action(
    async (
      address: string,
      first: string,
      last: string,
      o: {
        consent: string;
        for: string;
        signatureFile?: string;
        photoUrl?: string;
        warmup?: boolean;
        warmupLike?: string;
        handoff?: boolean;
        niches: string;
        activity?: boolean;
        dryRun?: boolean;
      },
    ) => {
      const list = (v: string) =>
        v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      const key = address.toLowerCase();
      await patient(
        api.run("workspace-inbox", key).run({
          address: key,
          givenName: first,
          familyName: last,
          consents: list(o.consent),
          purposes: list(o.for),
          ...(o.signatureFile ? { signatureHtml: await readFile(o.signatureFile, "utf8") } : {}),
          ...(o.photoUrl ? { photoUrl: o.photoUrl } : {}),
          warmup: o.warmup ?? false,
          ...(o.warmupLike ? { warmupLike: o.warmupLike } : {}),
          handoff: o.handoff ?? false,
          niches: o.niches === "all" ? "all" : list(o.niches),
          activity: o.activity ?? false,
          dryRun: o.dryRun ?? false,
        }),
      );
      console.log(
        `started workspace-inbox/${key}; watch: autobrowse status workspace-inbox ${key}`,
      );
    },
  );

program
  .command("domains <words...>")
  .description(
    "Sending-domain ideas: the brand's spellings × extensions, with Cloudflare's price; buy one with `domain <name>`",
  )
  .option("--tld <list>", "extensions, comma list", DEFAULT_TLDS.join(","))
  .option("--max <usd>", "hide free ones that cost more than this a year")
  .option("--all", "also list the ones someone else holds or Cloudflare cannot sell")
  .option("--digits", "also one letter swapped for a look-alike digit (wrenautomati0n)")
  .action(
    async (words: string[], o: { tld: string; max?: string; all?: boolean; digits?: boolean }) => {
      if (!settings.cloudflareApiToken || !settings.cloudflareAccountId)
        throw new Error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID: autobrowse env pull");
      const cf = cloudflare({
        apiToken: settings.cloudflareApiToken,
        accountId: settings.cloudflareAccountId,
        http: httpClient(),
      });
      const max = o.max ? Number(o.max) : Number.POSITIVE_INFINITY;
      const quotes = await cf.check(
        domainIdeas(words, o.tld.split(","), { digits: o.digits === true }),
      );
      for (const q of quotes) {
        if (q.registrable) {
          if (Number(q.price) <= max)
            console.log(`free   $${q.price?.padEnd(6)} renews $${q.renewal?.padEnd(6)} ${q.name}`);
        } else if (q.reason === "domain_unavailable" && (await cf.registered(q.name)))
          console.log(`ours                               ${q.name}`);
        else if (o.all) console.log(`${(q.reason ?? "no").padEnd(34)} ${q.name}`);
      }
    },
  );

group(group(program, "workspace"), "inbox")
  .command("name <address> <first> <last>")
  .description(
    "The name mail shows beside a Workspace inbox (users cannot change it themselves): set through the admin API",
  )
  .action(async (address: string, first: string, last: string) => {
    const { googleAdminFor } = await import("./services.js");
    const { SCOPES } = await import("../google/auth.js");
    // Only the user scope: a name needs nothing more.
    await googleAdminFor(settings, undefined, [SCOPES.directoryUser]).setName(
      address.toLowerCase(),
      first,
      last,
    );
    console.log(`${address}: name is now ${first} ${last} (mail shows it within minutes)`);
  });

group(group(program, "workspace"), "inbox")
  .command("photo <address> <file>")
  .description(
    "A Workspace inbox's picture through the admin API, no sign-in (PNG or JPEG, still); `all` = every active user; `google photo` keeps a GIF animated but signs in",
  )
  .action(async (address: string, file: string) => {
    const { readFile } = await import("node:fs/promises");
    const { googleAdminFor } = await import("./services.js");
    const { SCOPES } = await import("../google/auth.js");
    const mimeType = /\.jpe?g$/i.test(file) ? "image/jpeg" : "image/png";
    const admin = googleAdminFor(settings, undefined, [SCOPES.directoryUser]);
    const image = await readFile(file);
    const to =
      address === "all"
        ? (await admin.listUsers()).filter((u) => !u.suspended).map((u) => u.primaryEmail)
        : [address];
    for (const a of to) {
      await admin.setPhoto(a.toLowerCase(), image, mimeType);
      console.log(`${a}: picture set (Gmail shows it within a day)`);
    }
  });

group(program, "warmup")
  .command("copy <like> [emails...]")
  .description(
    "Instantly: copy one inbox's warmup and sending settings onto others (every other inbox when none named)",
  )
  .option("--dry-run", "say what differs, change nothing")
  .action(async (like: string, emails: string[], o: { dryRun?: boolean }) => {
    const { instantlyFor } = await import("./services.js");
    const ins = await instantlyFor(settings);
    if (!ins) throw new Error("no INSTANTLY_API_KEY in the environment or the env store");
    const want = await ins.settings(like);
    if (!want.warmup) throw new Error(`Instantly has no warmup settings on ${like}`);
    const targets =
      emails.length > 0
        ? emails
        : (await ins.accounts()).map((a) => a.email).filter((e) => e !== like);
    for (const email of targets) {
      const have = await ins.settings(email);
      const differs = Object.keys(want).filter(
        (k) =>
          JSON.stringify(have[k as keyof typeof have]) !==
          JSON.stringify(want[k as keyof typeof want]),
      );
      if (differs.length === 0) {
        console.log(`${email}: already alike`);
        continue;
      }
      if (!o.dryRun) await ins.setSettings(email, want);
      console.log(`${email}: ${o.dryRun ? "differs in" : "set"} ${differs.join(", ")}`);
    }
  });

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
    console.log(`GATE ${s.gate.name} at ${s.gate.step} since ${s.gate.openedAt}: ${s.gate.prompt}`);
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
    const q = { limit: Number(opts.limit) || 100, ...(opts.before ? { before: opts.before } : {}) };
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

registerRecordCommands(program, settings, local);
registerSiteCommands(program, local, api, siteCallsDirFor(settings));
registerUnsubscribe(program, local);
registerAwsCommands(program, local, settings);
registerLangfuseCommands(program, () => envStoreFor(settings));
registerConnectorsCommands(program, {
  store: () => envStoreFor(settings),
  sites: () => local().backend.sites,
  runner: () => local().parts.browser,
});
registerReachCommands(
  program,
  () => envStoreFor(settings),
  local,
  spentKeysFor(settings),
  expandHome(settings.profilesDir),
  keysDepFor(settings),
  () => egressFor(settings),
);
registerShotsCommands(program, settings);
registerApplyCommand(program, settings);
registerShareCommands(program);
registerWatchedCommands(program, settings);
registerModsCommands(program, settings);
registerRunsCommands(program, settings, local);
registerTeachCommand(program, settings);
registerFilmCommand(program);
registerRepairsCommands(program, settings);
registerScreensCommands(program, settings);
program
  .command("fingerprint [profile]")
  .description(
    "How a browser looks to X, LinkedIn and Cloudflare: its IP's network and time zone, its page, and what gives it away. Runs in the profile, through its proxy",
  )
  .option("--headed", "show the browser")
  .option("--box", "run it on the worker behind Restate (the box: deploy/scripts/box.sh start)")
  .option("--json", "the whole reading as JSON")
  .action(
    async (profile: string | undefined, o: { headed?: boolean; box?: boolean; json?: boolean }) => {
      const { fingerprint } = await import("../browser/flows/fingerprint.js");
      const flow = profile ? { ...fingerprint, site: profile } : fingerprint;
      const got = o.box
        ? await patient(
            api
              .browser()
              .flow({ name: "fingerprint/check", input: {}, ...(profile ? { profile } : {}) }),
          )
        : await runLeg(
            local({ headless: o.headed ? false : settings.browserHeadless }).parts.browser,
            flow,
            {},
          );
      const f = got as import("../browser/flows/fingerprint.js").Fingerprint;
      if (o.json) return console.log(JSON.stringify(f, null, 2));
      const ip = f.ip;
      console.log(
        `ip       ${ip ? `${ip.ip}  ${ip.org ?? "?"}  ${[ip.region, ip.country].filter(Boolean).join(", ")}  ${ip.timezone ?? ""}` : "unknown"}`,
      );
      const p = f.page;
      console.log(`browser  ${p.userAgent}`);
      console.log(
        `         ${p.timezone} · ${p.languages.join(",")} · ${p.cores} cores · ${p.screen.width}x${p.screen.height} · h264 ${p.h264 ? "yes" : "no"} · plugins ${p.plugins}`,
      );
      console.log(`webgl    ${p.webgl.renderer ?? "none"}`);
      console.log(`webrtc   ${p.webrtc.join(", ") || "no public IP"}`);
      console.log(f.tells.length ? `tells    ${f.tells.join("\n         ")}` : "tells    none");
      if (f.tells.length) process.exitCode = 1;
    },
  );

program
  .command("reap")
  .description(
    "Stop browsers whose owner died (they hold their profile); a live owner's browser is never touched",
  )
  .option("--dry", "name them only")
  .action(async (o: { dry?: boolean }) => {
    const { reapCodeSignClones, reapOrphans, reapTempDirs } = await import("../browser/reap.js");
    const { expandHome } = await import("../google/auth.js");
    const gone = await reapOrphans(expandHome(settings.profilesDir), o.dry ? { dry: true } : {});
    if (!gone.length) console.log("no orphaned browsers");
    if (!o.dry) console.log(`${await reapTempDirs()} stale temp folders removed`);
    if (!o.dry)
      console.log(
        `${(await reapCodeSignClones()).length} Chrome app copies left by a killed Chrome removed`,
      );
    for (const x of gone)
      console.log(`${o.dry ? "orphan" : "stopped"} ${x.profile} (pid ${x.pid})`);
  });
program
  .command("load")
  .description(
    "Browsers on any profile folder (with the job that launched each) and OS memory, for a host scheduler",
  )
  .option("--json", "as JSON")
  .action(async (o: { json?: boolean }) => {
    const { loadNow } = await import("../browser/load.js");
    const v = await loadNow();
    if (o.json) return console.log(JSON.stringify(v));
    console.log(
      `memory ${v.memory.level}, ${v.memory.freePct ?? "?"}% free; ${v.browsers.length} browsers`,
    );
    for (const b of v.browsers) console.log(`${b.pid}  ${b.job ?? "-"}  ${b.dir}`);
  });
program
  .command("trim")
  .description(
    "Free disk in closed browser profiles: every cache goes, shared component files become one APFS copy; cookies and storage untouched (the desk does this daily)",
  )
  .option("--dry", "count only")
  .action(async (o: { dry?: boolean }) => {
    const { trimWording } = await import("../browser/profile-trim.js");
    const { profileTrimFor } = await import("./services.js");
    const r = await profileTrimFor(settings, o.dry ? { dry: true } : {});
    for (const line of trimWording(r, !!o.dry)) console.log(line);
    if (r.cloneError) process.exitCode = 1;
  });
const browsers = program
  .command("browsers")
  .description(
    "Every browser of ours on this machine (opener, age, memory, job) and every explore server (idle, held); warnings name their fix",
  )
  .option("--json", "as JSON, warnings included")
  .action(async (o: { json?: boolean }) => {
    const { browsersNow, warnings } = await import("../browser/browsers.js");
    const { expandHome } = await import("../google/auth.js");
    const v = await browsersNow(expandHome(settings.profilesDir));
    if (o.json) return console.log(JSON.stringify({ ...v, warnings: warnings(v) }, null, 2));
    const ago = (s: number) =>
      s >= 86_400
        ? `${Math.floor(s / 86_400)}d`
        : s >= 3600
          ? `${Math.floor(s / 3600)}h`
          : `${Math.floor(s / 60)}m`;
    const rows = [
      ...v.browsers.map((b) => [
        String(b.pid),
        bold(b.opener),
        b.profile,
        ago(b.age),
        `${b.mb} MB`,
        b.job ? `job ${b.job}` : "",
      ]),
      ...v.explorers.map((e) => [
        `:${e.port}`,
        bold(e.site),
        e.driver,
        `up ${ago((Date.now() - Date.parse(e.startedAt)) / 1000)}`,
        `${e.mb} MB driver${e.held ? `, ${warn("held")}` : `, idle ${e.idleMinutes}m`}`,
        "",
      ]),
    ];
    for (const line of columns(rows)) console.log(line);
    console.log(
      dim(
        `${v.browsers.length} browsers, ${v.totalMb} MB (${Math.round((100 * v.totalMb) / (v.ramMb || 1))}% of RAM); ${v.explorers.length} explore servers`,
      ),
    );
    for (const w of warnings(v)) console.log(warn(w));
    // exits, escalation, hot sites and GB today (`browser/egress`)
    for (const line of egressFor(settings).describe()) console.log(dim(`egress ${line}`));
    const { reserves } = await import("../browser/reserve.js");
    for (const [profile, r] of Object.entries(reserves()))
      console.log(warn(`${profile} reserved from the desk until ${r.until} (${r.by}: ${r.why})`));
  });
browsers
  .command("update-chrome")
  .description(
    "Install Chrome for Testing's last-known-good Stable (the chrome engine's build on a Mac) if it is new; keeps the newest two (the desk runs it daily)",
  )
  .option("--json", "as JSON")
  .action(async (o: { json?: boolean }) => {
    if (process.platform !== "darwin")
      throw new Error(
        "update-chrome: Chrome for Testing runs on a Mac only; Linux runs Google Chrome",
      );
    const { updateChrome } = await import("../browser/chrome-testing.js");
    const r = await updateChrome();
    if (o.json) return console.log(JSON.stringify(r, null, 2));
    console.log(
      `Chrome for Testing ${r.version}: ${r.installed ? "installed" : "already the newest"}`,
    );
    if (r.removed.length) console.log(dim(`removed ${r.removed.join(", ")}`));
    if (settings.chromeBuild !== "testing")
      console.log(warn("CHROME_BUILD=stable: the chrome engine runs Google Chrome.app"));
  });
browsers
  .command("reserve <profile>")
  .description(
    "The desk opens no browser on <profile> until the reserve ends: its browser there closes now, its watcher pauses, its calls wait. Explore sessions still open it",
  )
  .option("--minutes <n>", "how long", "60")
  .requiredOption("--by <who>", "your session id")
  .requiredOption("--why <text>", "what it is for")
  .action(async (profile: string, o: { minutes: string; by: string; why: string }) => {
    const minutes = Number(o.minutes);
    if (!(minutes > 0 && minutes <= 24 * 60)) throw new Error("--minutes: 1 to 1440");
    const { reserve } = await import("../browser/reserve.js");
    const { browsersNow } = await import("../browser/browsers.js");
    const { expandHome } = await import("../google/auth.js");
    const r = reserve(profile, minutes, { by: o.by, why: o.why });
    const v = await browsersNow(expandHome(settings.profilesDir));
    const closed: number[] = [];
    for (const b of v.browsers.filter((b) => b.profile === profile && b.opener === "desk")) {
      process.kill(b.pid, "SIGTERM");
      closed.push(b.pid);
    }
    console.log(JSON.stringify({ profile, ...r, closed }));
  });
browsers
  .command("unreserve <profile>")
  .description("End a reserve: the desk opens <profile> again at its next call or watcher sweep")
  .action(async (profile: string) => {
    const { unreserve } = await import("../browser/reserve.js");
    console.log(JSON.stringify({ profile, unreserved: unreserve(profile) }));
  });
browsers
  .command("stop <target>")
  .description(
    "Close one by port, pid or profile: an explore server (journal kept), an orphan, a live CLI's with --force; never the desk's, a worker's or a browser not ours",
  )
  .option("--forget", "an explore server: drop its journal too")
  .option("--force", "a browser a live CLI owns")
  .action(async (target: string, o: { forget?: boolean; force?: boolean }) => {
    const { browsersNow } = await import("../browser/browsers.js");
    const { expandHome } = await import("../google/auth.js");
    const v = await browsersNow(expandHome(settings.profilesDir));
    const hits = v.browsers.filter((b) => String(b.pid) === target || b.profile === target);
    if (hits.length > 1) throw new Error(`${target} is open ${hits.length} times: name a pid`);
    const b = hits[0];
    const port =
      v.explorers.find((e) => String(e.port) === target)?.port ??
      Number(/^(?:explore|agent|teach):(\d+)$/.exec(b?.opener ?? "")?.[1] ?? 0);
    if (port) {
      const { post, endProcess, CLOSE_WAIT_MS } = await import("../explore/stop.js");
      const pid = v.explorers.find((e) => e.port === port)?.pid ?? null;
      const r = await post(port, { cmd: "close", keep: !o.forget });
      if (!r.ok && r.body) throw new Error(`explore ${port} did not close: ${r.body}`);
      if (!r.ok && pid === null)
        throw new Error(`explore ${port} does not answer and names no process`);
      // no answer: the process is stuck, nothing to wait for
      const how = pid === null ? "exited" : await endProcess(pid, r.ok ? CLOSE_WAIT_MS : 0);
      return console.log(
        `closed explore ${port}${how === "exited" ? "" : ` (pid ${pid} did not ${r.ok ? "leave" : "answer"}: ended by ${how})`}${o.forget ? "" : " (journal kept: the next session on it resumes)"}`,
      );
    }
    if (!b) throw new Error(`no browser or explore server matches ${target}`);
    if (b.opener === "desk" || b.opener === "worker")
      throw new Error(
        `${b.profile} is the ${b.opener}'s: it may hold a gate's half-filled page; it closes itself`,
      );
    if (b.opener === "cli" && !o.force)
      throw new Error(`a live autobrowse CLI owns ${b.profile}: --force to stop it anyway`);
    if (b.opener !== "orphan" && b.opener !== "cli")
      throw new Error(`${b.profile} (pid ${b.pid}) is not ours to stop (${b.opener})`);
    process.kill(b.pid, "SIGTERM");
    console.log(`stopped ${b.profile} (pid ${b.pid}, ${b.opener})`);
  });
registerDoCommands(program, local);
registerAuthCommands(program, settings, (workflow, key, plan) =>
  patient(api.run(workflow, key).run({ ...plan, dryRun: false })),
);
registerNeedsCommands(program, () => ({
  context: needsContextFor(settings),
  done: fileDone(settings.needsDoneFile),
  credentials: () => credentialsFor(settings),
  sites: () => local().backend.sites ?? null,
}));
registerAccountsCommands(program, () => ({
  identities: identitiesFor(settings),
  credentials: credentialsFor(settings, { armed: false }),
  env: (n) => process.env[n],
  envNames: () => Object.keys(process.env),
  workspaceDomain: settings.googleWorkspaceDomain?.toLowerCase() ?? null,
  // one read of the inbox, so a dead token shows dead (WA-1572)
  readInbox: async (inbox) => {
    const { gmailFor } = await import("./services.js");
    await gmailFor(settings).search(inbox, "in:anywhere", 1);
  },
  // The list is this command's own: each push is the whole list again.
  push: (text) => envStoreFor(settings).put("AUTOBROWSE_ACCOUNTS", text, { replace: true }),
  // the address's sources raced (src/mail, WA-1588)
  code: async (address, o) => (await import("./services.js")).mailboxFor(settings).code(address, o),
  link: async (address, o) => (await import("./services.js")).mailboxFor(settings).link(address, o),
  mail: async (address, since) =>
    (await import("./services.js")).mailboxFor(settings).mail(address, { since }),
  legacy: {
    // raw: the store's parse keeps no field it does not know
    records: () =>
      readFile(expandHome(settings.accountsFile), "utf8").then(
        (t) => JSON.parse(t) as unknown[],
        () => [],
      ),
    forwards: () => legacyForwards(process.env, settingsPath()),
  },
}));
registerEnvCommands(program, settings, {
  store: () => envStoreFor(settings),
  versions: (name) => envVersions(settings, name),
  filledBy: (name) => envNameKey(keyStoreFor(settings), settings.owner, name),
});
registerSettingsCommands(program, settings);
registerDesktopCommands(program, tmpdir(), settings);
registerWalletCommands(program, settings);
registerFilesCommands(program, settings);
registerCallsCommands(program, settings);
registerSkillsCommands(program);
registerEvalsCommands(program, settings);
registerJobCommands(program, settings);
registerAutotrackCommands(program, settings);
registerAuthbridgeCommands(program, settings);
registerAccessCommands(program, settings);

tidyHelp(program);
const asJson = helpJson(program, process.argv.slice(2));
if (asJson) {
  console.log(JSON.stringify(asJson));
  process.exit(0);
}
program
  .hook("postAction", async (_, cmd) => {
    await local.closeBrowsers();
    if (cmd.parent?.name() !== "share") await sendAfterCommand();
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
