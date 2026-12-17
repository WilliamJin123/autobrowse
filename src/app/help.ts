/**
 * `autobrowse --help` as a reader scans it: commands in groups, one short
 * line each, no `[options]` noise; a command's own list gives each
 * subcommand its first clause. `autobrowse help <command>` keeps the whole
 * description.
 */

import type { Command } from "commander";
import type { HelpNode } from "../skills-pack.js";

/** Groups in print order; each command with its one line. A command missing here lands in "More", by its first clause: give it a line. */
const GROUPS: [string, [string, string][]][] = [
  [
    "Do things",
    [
      ["do", "Say what you want; it runs or builds it"],
      ["task", "A queued goal, done by Claude Code in tmux"],
      ["list", "Find anything it can do, by words"],
      ["skills", "The agent skill: list, read, install"],
      ["workflows", "What it can run; a name shows its inputs"],
      ["run", "Start a run from a plan"],
      ["try", "Run a workflow here, no Restate"],
      ["runs", "Runs, newest first"],
      ["status", "Where a run is"],
      ["job", "Start a handler now, collect it later"],
      ["calls", "Calls OBS recorded here; notes land in wren"],
    ],
  ],
  [
    "Drive a browser",
    [
      ["explore", "Hold a browser open, drive it by `cmd`"],
      ["cmd", "One command to it; `cmd help` lists them"],
      ["stop", "End it, with a verdict"],
      ["port", "Claim a free session port"],
      ["hub", "The live view of every session on this Mac"],
      ["open", "An account's own profile in Chrome, for you"],
      ["bring-back", "A session moved to Chrome returns to its port"],
    ],
  ],
  [
    "Steer a run",
    [
      ["approve", "Say yes at a run's gate"],
      ["reject", "Say no at a run's gate"],
      ["pause", "Pause a run"],
      ["play", "Resume a paused run"],
      ["reset", "Forget everything about a run"],
    ],
  ],
  [
    "Sites and the web",
    [
      ["site", "Services in their official API's shape"],
      ["sites", "Supported sites, and what each can do"],
      ["tools", "Every workflow and leg, by site"],
      ["facets", "Each search's own sort and filters"],
      ["limits", "Daily caps and pace, by site and account"],
      ["connectors", "wren's HubSpot, QuickBooks and Jobber apps"],
      ["apply", "Apply to a job from your profile"],
      ["login", "Sign in to a site with its stored login"],
      ["signup", "Make an account (password minted and sealed)"],
      ["known", "Is there an account for this address?"],
      ["read", "A page as plain text"],
      ["search", "Web search"],
      ["maps", "Google Maps listings → lead CSV"],
      ["records", "A list page as rows; kept as a walk"],
      ["people", "LinkedIn people → lead CSV (as Wren)"],
      ["unsubscribe", "Leave an inbox's mailing lists"],
    ],
  ],
  [
    "Domains and mail",
    [
      ["domain", "Provision a sending domain end to end"],
      ["redirect", "301 a domain to the main site"],
      ["domains", "Domain ideas with Cloudflare prices"],
      ["workspace", "Workspace inboxes and the logo"],
      ["warmup", "Copy one Instantly inbox's warmup to others"],
      ["google", "A Google account's profile picture"],
    ],
  ],
  [
    "Accounts and secrets",
    [
      ["needs", "What only you can give, and how"],
      ["setup", "Ask once for missing root credentials"],
      ["accounts", "Which address is for what (pays, sends, …)"],
      ["creds", "Site logins: who, what for, how it signs in"],
      ["env", "Secrets in and out of SSM"],
      ["auth", "Sign-in state, read from disk"],
      ["authbridge", "Sign-ins sealed in S3, restored anywhere"],
      ["files", "Files for forms: resume, transcript, IDs"],
      ["access", "What each agent may use"],
      ["mfa", "Passkeys, authenticator seeds, recovery codes"],
      ["cli-login", "Sign in aws, gcloud or wrangler"],
      ["cloudflare", "Mint and store a Cloudflare API token"],
    ],
  ],
  [
    "Money",
    [
      ["wallet", "Cards: credit pays, debit only where allowed"],
      ["profile", "Who you are and where cards bill"],
      ["spend", "Every payment-gate decision"],
      ["ledger", "Check the ledgers' hash chains"],
    ],
  ],
  [
    "Build and fix flows",
    [
      ["agent", "An agent explores toward a goal"],
      ["record", "Record a chore in a headed browser"],
      ["teach", "Do a chore by hand once; it becomes a walk"],
      ["compile", "Recording → workflow module"],
      ["finish", "A model finishes a compiled workflow"],
      ["repair", "An agent picks up a stopped flow"],
      ["heal", "Fix a failed compiled step, prove it again"],
      ["history", "Explore runs, watched flows, repairs, screens"],
      ["walks", "Flows built from runs that reached a goal"],
      ["probe", "Prove each site and workflow still works"],
      ["mods", "Share what it learned about a site"],
      ["share", "Scrubbed traces sent to Wren: on, off"],
    ],
  ],
  [
    "Film",
    [
      ["film", "Film a scripted terminal and its browsers"],
      ["film-sheet", "Contact sheets of a video"],
      ["obs", "Record the screen with OBS"],
      ["autotrack", "A device's recorded sessions"],
    ],
  ],
  [
    "This machine",
    [
      ["worker", "Serve the workflows: engine, UI and API"],
      ["settings", "Settings that are not secrets"],
      ["traces", "Playwright traces: kept, then swept"],
      ["trim", "Free disk in closed browser profiles"],
      ["doctor", "What answers right now"],
      ["stats", "Tokens, agent steps, success, evals"],
      ["fingerprint", "How a browser looks to bot checks"],
      ["browsers", "Our browsers: owner, memory, stop one"],
      ["reap", "Stop browsers whose owner died"],
      ["load", "Browsers and memory, for a scheduler"],
      ["shots", "Screenshots kept in the bucket"],
      ["desktop", "Apps, menus and dialogs outside the browser"],
      ["langfuse", "Langfuse as the trace back end"],
    ],
  ],
];

const term = (c: Command): string =>
  [
    c.name(),
    ...c.registeredArguments.map((a) => {
      const n = `${a.name()}${a.variadic ? "..." : ""}`;
      return a.required ? `<${n}>` : `[${n}]`;
    }),
  ].join(" ");

/**
 * A subcommand's line in its parent's list: the description up to its first
 * `:`, `;` or `. ` outside brackets ("Store a credential from stdin JSON: {…}"
 * → "Store a credential from stdin JSON").
 */
export function firstClause(text: string): string {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > i) i = close;
    } else if (
      depth === 0 &&
      (c === ":" || c === ";" || c === ".") &&
      /\s/.test(text[i + 1] ?? " ")
    )
      return text.slice(0, i);
  }
  return text;
}

/** Call once every command is registered. */
export function tidyHelp(program: Command): void {
  const placed = new Map<string, { group: string; line: string; rank: number }>();
  GROUPS.forEach(([group, rows], g) => {
    rows.forEach(([name, line], i) => {
      placed.set(name, { group: `${group}:`, line, rank: g * 100 + i });
    });
  });
  const rank = (c: Command) => placed.get(c.name())?.rank ?? Number.MAX_SAFE_INTEGER;
  for (const c of program.commands) {
    const p = placed.get(c.name());
    c.helpGroup(p?.group ?? "More:");
    c.summary(p?.line ?? firstClause(c.description()));
  }
  const commands = program.commands as Command[];
  commands.sort((a, b) => rank(a) - rank(b));
  program.configureHelp({ subcommandTerm: term });
  const nested = (c: Command): void => {
    if (!c.commands.length) return;
    c.configureHelp({
      subcommandTerm: term,
      subcommandDescription: (sub) => sub.summary() || firstClause(sub.description()),
    });
    for (const sub of c.commands) nested(sub);
  };
  for (const c of commands) nested(c);
}

export interface HelpJson {
  command: string;
  summary: string;
  description: string;
  usage: string;
  options: { flags: string; description: string }[];
  commands: { name: string; summary: string; group: string | null }[];
  /** Commands to run next: the finder and a subcommand's own help. */
  next: string[];
}

/** Every command under `c`, for `--help --json --all` and llms.txt (U21). */
export function helpTree(c: Command): HelpNode {
  return {
    name: c.name(),
    summary: c.summary() || firstClause(c.description()),
    flags: c.options.flatMap((o) => (o.long ? [o.long] : [])),
    commands: c.commands.map(helpTree),
  };
}

/**
 * `autobrowse [cmd…] --help --json` (U3): the command an argv names, as JSON, for an agent.
 * Null when the argv does not ask for it.
 */
export function helpJson(
  program: Command,
  argv: readonly string[],
): HelpJson | (HelpNode & { command: string }) | null {
  if (!argv.includes("--json") || !(argv.includes("--help") || argv.includes("-h"))) return null;
  let at = program;
  const path: string[] = [];
  for (const word of argv.filter((a) => !a.startsWith("-"))) {
    const sub = at.commands.find((c) => c.name() === word || c.aliases().includes(word));
    if (!sub) break;
    at = sub;
    path.push(sub.name());
  }
  const name = ["autobrowse", ...path].join(" ");
  if (argv.includes("--all")) return { command: name, ...helpTree(at) };
  return {
    command: name,
    summary: at.summary() || firstClause(at.description()),
    description: at.description(),
    usage: `${name} ${at.usage()}`.trim(),
    options: at.options.map((o) => ({ flags: o.flags, description: o.description })),
    commands: at.commands.map((c) => ({
      name: c.name(),
      summary: c.summary() || firstClause(c.description()),
      group: c.helpGroup() || null,
    })),
    next: [
      "autobrowse list <words> --json",
      ...(at.commands.length ? [`${name} <command> --help --json`] : []),
    ],
  };
}
