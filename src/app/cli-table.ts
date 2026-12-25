/**
 * Every command and the file that registers it. A start loads only the files behind the
 * word it was given (`filesFor`); help and an unknown word load them all, in this order.
 */
import type { Command } from "commander";
import type { LocalBackend } from "./backend.js";
import type { Settings } from "./config.js";

export interface CliContext {
  program: Command;
  settings: Settings;
  /** The in-process backend, built (and its code loaded) at the first call. */
  local: LocalBackend;
}

export interface CommandFile {
  /** The top-level words this file registers or adds to (`test/cli-table.test.ts` holds them true). */
  words: readonly string[];
  /** False: none of its commands reads `SITE_LOGINS`, so the owner's data logins stay unread. */
  logins?: false;
  add(c: CliContext): Promise<void>;
}

const client = async (settings: Settings) => (await import("./client.js")).clientFor(settings);

export const COMMAND_FILES: readonly CommandFile[] = [
  {
    words: ["workflows", "tools", "facets", "sites", "probe", "run", "worker", "try"],
    add: async (c) =>
      (await import("./cli-workflows.js")).registerWorkflowCommands(c.program, c.settings, c.local),
  },
  {
    words: ["domain", "redirect", "workspace", "domains", "warmup"],
    add: async (c) =>
      (await import("./cli-domains.js")).registerDomainCommands(c.program, c.settings),
  },
  {
    words: ["approve", "reject", "pause", "play", "reset", "status", "runs"],
    logins: false,
    add: async (c) => (await import("./cli-steer.js")).registerSteerCommands(c.program, c.settings),
  },
  {
    words: [
      "explore",
      "hub",
      "open",
      "bring-back",
      "cmd",
      "task",
      "port",
      "stop",
      "record",
      "agent",
      "workspace",
      "signup",
      "known",
      "repair",
      "heal",
      "compile",
      "finish",
    ],
    add: async (c) =>
      (await import("./cli-record.js")).registerRecordCommands(c.program, c.settings, c.local),
  },
  {
    words: ["limits", "site"],
    add: async (c) => {
      const { siteCallsDirFor } = await import("./services-state.js");
      (await import("./cli-site.js")).registerSiteCommands(
        c.program,
        c.local,
        () => client(c.settings),
        siteCallsDirFor(c.settings),
      );
    },
  },
  {
    words: ["unsubscribe"],
    add: async (c) =>
      (await import("./cli-unsubscribe.js")).registerUnsubscribe(c.program, c.local),
  },
  {
    words: ["cli-login", "cloudflare"],
    add: async (c) =>
      (await import("./cli-aws.js")).registerAwsCommands(c.program, c.local, c.settings),
  },
  {
    words: ["langfuse"],
    logins: false,
    add: async (c) => {
      const { envStoreFor } = await import("./services-keys.js");
      (await import("./cli-langfuse.js")).registerLangfuseCommands(c.program, () =>
        envStoreFor(c.settings),
      );
    },
  },
  {
    words: ["connectors"],
    add: async (c) => {
      const { envStoreFor } = await import("./services-keys.js");
      (await import("./cli-connectors.js")).registerConnectorsCommands(c.program, {
        store: () => envStoreFor(c.settings),
        sites: async () => (await c.local()).backend.sites,
        runner: async () => (await c.local()).parts.browser,
      });
    },
  },
  {
    words: ["doctor"],
    add: async (c) =>
      (await import("./cli-doctor.js")).registerDoctorCommand(c.program, c.settings, c.local),
  },
  {
    words: ["read", "search"],
    logins: false,
    add: async (c) => (await import("./cli-read.js")).registerReadCommands(c.program, c.settings),
  },
  {
    words: ["maps", "people"],
    add: async (c) => (await import("./cli-reach.js")).registerLeadCommands(c.program, c.local),
  },
  {
    words: ["shots", "traces"],
    logins: false,
    add: async (c) => (await import("./cli-shots.js")).registerShotsCommands(c.program, c.settings),
  },
  {
    words: ["apply"],
    add: async (c) => (await import("./cli-apply.js")).registerApplyCommand(c.program, c.settings),
  },
  {
    words: ["history"],
    add: async (c) =>
      (await import("./cli-watched.js")).registerWatchedCommands(c.program, c.settings),
  },
  {
    words: ["mods"],
    add: async (c) => (await import("./cli-mods.js")).registerModsCommands(c.program, c.settings),
  },
  {
    words: ["history", "walks", "records", "stats"],
    add: async (c) =>
      (await import("./cli-runs.js")).registerRunsCommands(c.program, c.settings, c.local),
  },
  {
    words: ["teach"],
    add: async (c) => (await import("./cli-teach.js")).registerTeachCommand(c.program, c.settings),
  },
  {
    words: ["film", "film-sheet", "obs"],
    logins: false,
    add: async (c) => (await import("./cli-film.js")).registerFilmCommand(c.program),
  },
  {
    words: ["history"],
    add: async (c) => {
      const { registerRepairsCommands, registerScreensCommands } = await import("./cli-watched.js");
      registerRepairsCommands(c.program, c.settings);
      registerScreensCommands(c.program, c.settings);
    },
  },
  {
    words: ["fingerprint", "reap", "load", "trim", "browsers"],
    add: async (c) =>
      (await import("./cli-browsers.js")).registerBrowserCommands(c.program, c.settings, c.local),
  },
  {
    words: ["do", "list", "abilities"],
    add: async (c) => (await import("./cli-do.js")).registerDoCommands(c.program, c.local),
  },
  {
    words: [
      "setup",
      "creds",
      "ledger",
      "stats",
      "spend",
      "auth",
      "login",
      "workspace",
      "google",
      "mfa",
    ],
    add: async (c) =>
      (await import("./cli-auth.js")).registerAuthCommands(
        c.program,
        c.settings,
        async (workflow, key, plan) => {
          const { clientFor, patientFor } = await import("./client.js");
          return patientFor(c.settings)(
            clientFor(c.settings)
              .run(workflow, key)
              .run({ ...plan, dryRun: false }),
          );
        },
      ),
  },
  {
    words: ["needs"],
    add: async (c) => {
      const [{ registerNeedsCommands }, { fileDone }, { needsContextFor }, { credentialsFor }] =
        await Promise.all([
          import("./cli-needs.js"),
          import("./needs.js"),
          import("./owed.js"),
          import("./services-state.js"),
        ]);
      registerNeedsCommands(c.program, () => ({
        context: needsContextFor(c.settings),
        done: fileDone(c.settings.needsDoneFile),
        credentials: () => credentialsFor(c.settings),
        sites: async () => (await c.local()).backend.sites ?? null,
      }));
    },
  },
  {
    words: ["accounts"],
    add: async (c) => {
      const { accountsDepsFor } = await import("./accounts-deps.js");
      (await import("./cli-accounts.js")).registerAccountsCommands(c.program, () =>
        accountsDepsFor(c.settings),
      );
    },
  },
  {
    words: ["env"],
    logins: false,
    add: async (c) => {
      const [{ registerEnvCommands }, { envNameKey }, { envStoreFor, envVersions, keyStoreFor }] =
        await Promise.all([
          import("./cli-env.js"),
          import("../auth/keys.js"),
          import("./services-keys.js"),
        ]);
      registerEnvCommands(c.program, c.settings, {
        store: () => envStoreFor(c.settings),
        versions: (name) => envVersions(c.settings, name),
        filledBy: (name) => envNameKey(keyStoreFor(c.settings), c.settings.owner, name),
      });
    },
  },
  {
    words: ["settings"],
    logins: false,
    add: async (c) =>
      (await import("./cli-settings.js")).registerSettingsCommands(c.program, c.settings),
  },
  {
    words: ["desktop"],
    add: async (c) => {
      const { tmpdir } = await import("node:os");
      (await import("./cli-desktop.js")).registerDesktopCommands(c.program, tmpdir(), c.settings);
    },
  },
  {
    words: ["profile", "wallet"],
    add: async (c) =>
      (await import("./cli-wallet.js")).registerWalletCommands(c.program, c.settings),
  },
  {
    words: ["files"],
    add: async (c) => (await import("./cli-files.js")).registerFilesCommands(c.program, c.settings),
  },
  {
    words: ["skills"],
    logins: false,
    add: async (c) => (await import("./cli-skills.js")).registerSkillsCommands(c.program),
  },
  {
    words: ["stats"],
    add: async (c) => (await import("./cli-evals.js")).registerEvalsCommands(c.program, c.settings),
  },
  {
    words: ["job"],
    logins: false,
    add: async (c) => (await import("./cli-jobs.js")).registerJobCommands(c.program, c.settings),
  },
  {
    words: ["autotrack"],
    add: async (c) =>
      (await import("./cli-autotrack.js")).registerAutotrackCommands(c.program, c.settings),
  },
  {
    words: ["authbridge"],
    add: async (c) =>
      (await import("./cli-authbridge.js")).registerAuthbridgeCommands(c.program, c.settings),
  },
  {
    words: ["access"],
    logins: false,
    add: async (c) =>
      (await import("./cli-access.js")).registerAccessCommands(c.program, c.settings),
  },
];

/**
 * The files behind an argv (after the program's name): those of its command word, else every
 * file (no word, `help`, another program flag, a word no file has: its error suggests from all).
 */
export function filesFor(argv: readonly string[]): readonly CommandFile[] {
  let i = 0;
  while (argv[i] === "--owner" || argv[i]?.startsWith("--owner="))
    i += argv[i] === "--owner" ? 2 : 1;
  const word = argv[i];
  const hits = COMMAND_FILES.filter((f) => word !== undefined && f.words.includes(word));
  return hits.length ? hits : COMMAND_FILES;
}
