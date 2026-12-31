/**
 * `autobrowse task`: one queued goal done by a Claude Code session in tmux, on an explore
 * session with the live view (designs/2026-12-01-agent-task.md). The task, the exit table, the
 * once rule, the clocks, `cmd finish`, and the run itself over injected parts (cli-task.ts wires
 * the real ones).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { type ClaudeLaunch, claudeFlags, claudeLaunch } from "../claude/launch.js";
import { pidAlive } from "../explore/lease.js";
import {
  addStop,
  clearMemory,
  handoffText,
  journalOf,
  memoryDir,
  type Restored,
  readOnce,
  readStops,
  sweepOld,
} from "./task-resume.js";

/** A dir name and a tmux target: tmux turns `.` and `:` into `_`. */
export const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const EXIT_GLITCH = 75;
export const RETRY_AFTER_S = 120;
/** wren's host agent keeps the last 4,000 characters of output (host/agent.ts TAIL); the result line stays under it. */
export const OUTPUT_MAX = 3_000;
/** From the stop note to the end of the session. */
export const STOP_GRACE_MS = 2 * 60_000;
/** The run ends this long before the host's kill, so a result goes out. */
export const TIMEOUT_MARGIN_MIN = 3;
/** The host's slack under `timeoutMin` that zod keeps free. */
export const SLACK_MIN = 5;

export const taskSchema = (timeoutMin: number) =>
  z
    .object({
      id: z.string().regex(TASK_ID, "letters, digits, _ and - only, at most 64"),
      goal: z.string().min(1).max(8_000), // a caller's standing rules ride in the goal (careers ~3.8k)
      url: z.url().optional(),
      inputs: z
        .record(z.string(), z.unknown())
        .default({})
        .refine(
          (v) => JSON.stringify(v).length <= 20_000,
          "inputs: 20,000 characters of JSON at most",
        ),
      budget: z.object({ min: z.number().int().min(1).max(240) }).prefault({ min: 30 }),
      tools: z
        .object({
          signIn: z.boolean().default(true),
          codes: z.email().nullable().default(null),
          // may make an account: password minted and stored (credvault) before the form, placed unseen
          signup: z.email().nullable().default(null),
          allowDomains: z.array(z.string().min(1)).default([]),
          // the caller's own tools: Bash prefixes Claude may run, named in the prompt
          commands: z
            .array(
              z
                .object({ run: z.string().min(1).max(300), use: z.string().min(1).max(500) })
                .strict(),
            )
            .max(10)
            .default([]),
        })
        .strict()
        .prefault({}),
      // once: submits, sends and payments go through the send journal (designs/2026-12-10-task-resume.md R3)
      retry: z.enum(["once", "safe"]).default("once"),
      // the key a retry resumes under (careers: the posting): journal, stops and once acts outlive the task id
      resume: z.string().regex(TASK_ID, "letters, digits, _ and - only, at most 64").optional(),
      humanWaitMin: z.number().int().min(1).max(120).default(15),
      // the session's own launch: model, effort, resume and the like; the tool set stays the task's
      claude: claudeLaunch
        .pick({
          model: true,
          effort: true,
          fallbackModel: true,
          permissionMode: true,
          resume: true,
          forkSession: true,
          sessionId: true,
          appendSystemPrompt: true,
          agent: true,
        })
        .prefault({}),
    })
    .strict()
    .refine((t) => t.budget.min + t.humanWaitMin <= timeoutMin - SLACK_MIN, {
      message: `budget.min + humanWaitMin must be at most timeoutMin - ${SLACK_MIN} (${timeoutMin - SLACK_MIN})`,
    });
export type Task = z.output<ReturnType<typeof taskSchema>>;

export type TaskStatus = "done" | "failed" | "needs-human" | "budget";
export interface TaskResult {
  status: TaskStatus;
  output?: unknown;
  why?: string;
  /** `budget` only: which one ran out. */
  budget?: "budget.min" | "timeoutMin";
  /** The host run that wrote it (`JOB_RUN`): a later run never reads another's result. */
  run?: string | null;
}

export type TaskEnd =
  | { kind: "result"; result: TaskResult }
  /** Chrome did not start, the profile is busy, memory is critical: 75, no strike. */
  | { kind: "glitch"; why: string }
  /** Anything else: 1 and a strike; `fingerprint` groups it in the DLQ, so no ids in it. */
  | { kind: "fail"; fingerprint: string; why: string };

/** The exit code and the last lines; `job:result` is the very last on a known end. */
export function exitOf(end: TaskEnd, id: string | null): { code: number; lines: string[] } {
  if (end.kind === "glitch")
    return { code: EXIT_GLITCH, lines: [end.why, `job:retry-after ${RETRY_AFTER_S}`] };
  if (end.kind === "fail")
    return { code: 1, lines: [end.why, `job:fingerprint ${end.fingerprint}`] };
  const { run: _run, ...r } = end.result;
  let line = JSON.stringify({ id, ...r });
  if (line.length > OUTPUT_MAX + 500)
    line = JSON.stringify({
      id,
      ...r,
      output: { cut: true, text: JSON.stringify(r.output).slice(0, OUTPUT_MAX) },
    });
  return { code: 0, lines: [`job:result ${line}`] };
}

export const resultFile = (taskDir: string): string => join(taskDir, "result.json");

export function readResult(taskDir: string): TaskResult | null {
  try {
    return JSON.parse(readFileSync(resultFile(taskDir), "utf8")) as TaskResult;
  } catch {
    return null;
  }
}

const finishSchema = z
  .object({
    status: z.enum(["done", "failed", "needs-human"]),
    output: z.unknown().optional(),
    why: z.string().min(1).max(500).optional(),
  })
  .strict();

/**
 * The words after `cmd`, with a task's verbs read in each way agents write them: two words, one
 * string (`finish {…}`, `human "why"`) or JSON (`{"cmd":"finish",…}`).
 */
export function cmdWords(first: string, rest: string[]): { verb: string; rest: string[] } {
  const one = /^(finish|human|wait|help)\s+(.+)$/s.exec(first.trim());
  if (one) {
    const said = (one[2] as string).trim();
    const bare = /^(["'])(.*)\1$/s.exec(said)?.[2] ?? said;
    return { verb: one[1] as string, rest: [bare, ...rest] };
  }
  if (first.trim().startsWith("{"))
    try {
      const { cmd, id: _id, once: _once, ...keys } = JSON.parse(first) as Record<string, unknown>;
      if (cmd === "finish") return { verb: "finish", rest: [JSON.stringify(keys)] };
    } catch {
      // not JSON: the caller says so
    }
  return { verb: first, rest };
}

/** `autobrowse cmd finish '<json>'`: the result file, whole (a temp file, then a rename). */
export function finishTask(
  env: Record<string, string | undefined>,
  json: string,
): { said: string } {
  const dir = env.AUTOBROWSE_TASK_DIR;
  if (!dir) throw new Error("finish: only inside an autobrowse task (no AUTOBROWSE_TASK_DIR)");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error(
      'finish: give one JSON object: autobrowse cmd finish \'{"status":"done","output":…}\'',
    );
  }
  const got = finishSchema.safeParse(raw);
  if (!got.success) throw new Error(`finish: ${z.prettifyError(got.error)}`);
  const size = JSON.stringify(got.data.output ?? null).length;
  if (size > OUTPUT_MAX)
    throw new Error(
      `finish: output is ${size} characters of JSON; ${OUTPUT_MAX} at most. Keep what the goal asks for`,
    );
  const { status, output, why } = got.data;
  // the first finish ends the session: a bare one lost its question (Entergy 12-24)
  if (status !== "done" && !why?.trim())
    throw new Error(
      `finish: "${status}" needs a "why": what stopped you, in one or two sentences. Nothing was finished; send it again`,
    );
  const result: TaskResult = {
    status,
    ...(output !== undefined ? { output } : {}),
    ...(why ? { why } : {}),
    run: env.AUTOBROWSE_TASK_RUN || null,
  };
  const tmp = `${resultFile(dir)}.tmp`;
  writeFileSync(tmp, JSON.stringify(result), { mode: 0o600 });
  renameSync(tmp, resultFile(dir));
  return { said: `finished: ${result.status}. This session ends in a few seconds.` };
}

/** What the clocks say at one poll. A person wait stops the budget clock, not the overall one. */
export function tick(s: {
  now: number;
  startedAt: number;
  /** Person waits already over, in ms. */
  waitedMs: number;
  ask: { why: string; at: number } | null;
  budgetMin: number;
  humanWaitMin: number;
  timeoutMin: number;
  /** When the stop note went in; null before. */
  noteAt: number | null;
}): "go" | "note" | TaskResult {
  if (s.now - s.startedAt >= (s.timeoutMin - TIMEOUT_MARGIN_MIN) * 60_000)
    return {
      status: "budget",
      budget: "timeoutMin",
      why: `the run reached timeoutMin ${s.timeoutMin} less ${TIMEOUT_MARGIN_MIN}`,
    };
  if (s.noteAt !== null)
    return s.now - s.noteAt >= STOP_GRACE_MS
      ? {
          status: "budget",
          budget: "budget.min",
          why: `${s.budgetMin} min of work, then the stop note`,
        }
      : "go";
  if (s.ask && s.now - s.ask.at >= s.humanWaitMin * 60_000)
    return { status: "needs-human", why: s.ask.why };
  const worked = s.now - s.startedAt - s.waitedMs - (s.ask ? s.now - s.ask.at : 0);
  return worked >= s.budgetMin * 60_000 ? "note" : "go";
}

export const stopNote = (budgetMin: number): string =>
  `STOP: the task's budget (${budgetMin} min) is spent. Within 2 minutes run autobrowse cmd finish with what you have (status done, failed or needs-human, and a why); then this session ends.`;

/** The prompt file: the goal, the inputs, the port, the two verbs, the budget. */
export function promptText(
  t: Task,
  o: { site: string; port: number; skill: string; handoff?: string | null },
): string {
  return `# Task ${t.id}

You do one task in a browser for William. He watches this terminal and the browser, and may type here at any time: follow him.

## The task

Goal: ${t.goal}
Start page: ${t.url ?? "none given (the browser is open on a blank page)"}
Inputs (JSON): ${JSON.stringify(t.inputs)}
Budget: ${t.budget.min} min of work. A person wait does not count. At the end a STOP note comes; 2 min later this session ends.
${o.handoff ? `\n${o.handoff}\n` : ""}
## The browser

Chrome is open on the site profile \`${o.site}\` (an explore session on port ${o.port}, the port is set for you). Drive it with \`autobrowse cmd '<json>'\` only, one command at a time.
Read ${o.skill} for how to work. Each command, its keys and an example: \`autobrowse cmd help [name]\`. Skip its Session section: the session is open and you never start or stop one.

## Tools

Only \`autobrowse cmd …\`${t.tools.commands.length ? ", the commands below" : ""} and Read work here. Other tools and shell commands are refused.
${t.tools.commands.map((c) => `- \`${c.run} …\`: ${c.use}`).join("\n")}

## A person step

When only William can go on (a code on his phone, a choice that is his, a page that blocks you):
  autobrowse cmd human "<what you need from him, one line>"
Then run \`autobrowse cmd wait\` in the background (Bash run_in_background) and end your turn. His answer comes in this terminal, or as a note from the viewer, which wakes you. Never poll waitNote. With no answer in ${t.humanWaitMin} min the task ends as needs-human.

## The end

End the task with exactly one of:
  autobrowse cmd finish '{"status":"done","output":<JSON the goal asks for>}'
  autobrowse cmd finish '{"status":"failed","why":"<why it cannot be done>"}'
  autobrowse cmd finish '{"status":"needs-human","why":"<what William must do>"}'
Output is at most ${OUTPUT_MAX} characters of JSON. The session ends a few seconds after finish.
${t.retry === "once" ? '\nThis task acts once: never do a submit, a send or a payment twice. Give each such act an id and `"once": true` (`{"cmd":"click","hints":{…},"id":"submit-application","once":true}`); a click that reads submit, send or pay without it is refused. The mark outlives this session: a later run finds it and checks before it sends again.\n' : ""}`;
}

/** Shell single quotes. */
export const sq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** The task child's own install: how its session runs `autobrowse`. */
export interface TaskCli {
  node: string;
  args: string[];
  cwd: string;
  /** a checkout's `bin/autobrowse`: `cmd` skips the CLI's imports; an npm install has none */
  launcher: string | null;
}

/** `bin/autobrowse` of the checkout whose `src/app/cli.ts` is `entry`. */
export function launcherOf(entry: string): string | null {
  if (!entry.endsWith(join("src", "app", "cli.ts"))) return null;
  const file = join(dirname(entry), "..", "..", "bin", "autobrowse");
  return existsSync(file) ? file : null;
}

/** `autobrowse` first on the session's PATH: the same install as the task child, from its cwd. */
export function shimText(cli: TaskCli): string {
  // the launcher finds node on the PATH: the task child's own node first
  const run = cli.launcher
    ? `PATH=${sq(dirname(cli.node))}:"$PATH" exec ${sq(cli.launcher)}`
    : `exec ${[cli.node, ...cli.args].map(sq).join(" ")}`;
  return `#!/bin/sh\ncd ${sq(cli.cwd)} || exit 1\n${run} "$@"\n`;
}

/**
 * Env names a nested Claude Code must not see: its own session's ids, sockets and the nesting
 * check; an API key from autobrowse's env file (Claude asks to use it; William's login runs tasks).
 */
export const claudeEnvNames = (env: Record<string, string | undefined>): string[] =>
  Object.keys(env).filter(
    (k) =>
      (/^CLAUDE/.test(k) && k !== "CLAUDE_CONFIG_DIR") || /^ANTHROPIC_/.test(k) || k === "AI_AGENT",
  );

/**
 * An agent run's Claude: Sonnet at medium effort, permissions bypassed; the task's `claude` overrides.
 * Safe mode (owner 12-07): no CLAUDE.md, memory, skills, plugins, hooks or advisor; the prompt names the explore guide by path.
 */
export const TASK_CLAUDE: ClaudeLaunch = {
  model: "claude-sonnet-5-5",
  effort: "medium",
  permissionMode: "bypassPermissions",
  safeMode: true,
};

/** Claude Code's argv: the prompt file, the allow-list, `TASK_CLAUDE`'s flags (`bypassPermissions`), no MCP. */
export function claudeArgv(
  claude: string,
  promptFile: string,
  id: string,
  commands: Task["tools"]["commands"] = [],
  own: Task["claude"] = {},
): string[] {
  return [
    claude,
    // the prompt first: --tools and --allowedTools take a list
    `Read ${promptFile} and do the task in it.`,
    ...claudeFlags({
      name: `task-${id}`,
      ...TASK_CLAUDE,
      ...own,
      tools: ["Bash", "Read"],
      allowedTools: ["Bash(autobrowse cmd:*)", ...commands.map((c) => `Bash(${c.run}:*)`), "Read"],
      strictMcpConfig: true,
    }),
  ];
}

export function runScript(o: {
  argv: string[];
  bin: string;
  env: Record<string, string>;
  unset: string[];
}): string {
  return [
    "#!/bin/sh",
    ...(o.unset.length ? [`unset ${o.unset.join(" ")}`] : []),
    ...Object.entries(o.env).map(([k, v]) => `export ${k}=${sq(v)}`),
    `export PATH=${sq(o.bin)}:"$PATH"`,
    `exec ${o.argv.map(sq).join(" ")}`,
    "",
  ].join("\n");
}

export interface Tmux {
  has(name: string): boolean;
  start(name: string, cwd: string, script: string): void;
  kill(name: string): void;
  capture(name: string): string;
  /** tmux key names (`Enter`, `Down`, `Escape`), or text with `literal`. */
  keys(name: string, keys: string[], literal?: boolean): void;
  /** `task-*` sessions and the pid of the task child that started each (null: none set). */
  owned?(): { name: string; owner: number | null }[];
}

/** Kill `task-*` sessions whose task child is gone (SIGKILLed: its finally never ran). Returns their names. */
export function sweepTmux(tmux: Tmux, alive: (pid: number) => boolean): string[] {
  const gone = (tmux.owned?.() ?? []).filter((s) => s.owner !== null && !alive(s.owner));
  for (const s of gone) tmux.kill(s.name);
  return gone.map((s) => s.name);
}

export interface TaskBrowser {
  port: number;
  /** A retry: the page it opened, and the fields it filled again there. */
  resumed?: { url: string | null; restored: Restored | null };
  humanAsk(): { why: string; at: number } | null;
  /** The hub's Claude terminal on this tmux session; null takes it away. */
  terminal?(session: string | null): void;
  closed(): boolean;
  close(): Promise<void>;
}

export interface TaskDeps {
  env: Record<string, string | undefined>;
  /** `<artifactsDir>/tasks`: each task's dir below; Claude's cwd, trusted once. */
  root: string;
  /** Memory per resume key: `<resumeRoot>/<key>` (journal, stops, once acts). */
  resumeRoot: string;
  tmux: Tmux | null;
  claude: string | null;
  timeoutMin: number;
  /** The path key (`JOB_KEY`) or `--site`; null: `scratch-<id>`. */
  site: string | null;
  /** The CLI this child runs, for the shim. */
  cli: TaskCli;
  /** Where the explore skill's commands are. */
  skill: string;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Text when memory is too low to open a browser; null when fine. */
  memoryStop(): Promise<string | null>;
  open(o: { site: string; task: Task; taskDir: string; memDir: string }): Promise<TaskBrowser>;
  /** True when `err` is a busy profile (`ProfileBusy`). */
  busy(err: unknown): boolean;
  /** Called with the cleanup once a session exists: a SIGTERM runs it. */
  onStop?(fn: () => void): void;
  log(line: string): void;
  /** Poll step; 1 s. */
  pollMs?: number;
  /**
   * `site` blocked this machine's line since `since` and its next launch goes through a proxy
   * exit (`browser/egress`): the words. The run ends as a glitch: a retry, no strike.
   */
  moved?(site: string, since: number): string | null;
}

const TRUST = "Yes, I trust this folder";
/** Claude Code's folder trust prompt waits on a new cwd (default "No, exit"): pick yes. True once past. */
export function acceptTrust(tmux: Tmux, name: string): boolean {
  const pane = tmux.capture(name);
  if (!pane.includes(TRUST)) return /❯|>/.test(pane) && !/trust/i.test(pane);
  const picked = pane.split("\n").find((l) => l.includes("❯"));
  if (!picked?.includes(TRUST)) tmux.keys(name, ["Down"]);
  else tmux.keys(name, ["Enter"]);
  return false;
}

/** One task, start to end. Never throws: every way out is a `TaskEnd`. */
export async function runTask(
  raw: string,
  d: TaskDeps,
): Promise<{ id: string | null; end: TaskEnd }> {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return {
      id: null,
      end: { kind: "fail", fingerprint: "task input invalid", why: "stdin is not JSON" },
    };
  }
  const parsed = taskSchema(d.timeoutMin).safeParse(input);
  const id = parsed.success
    ? parsed.data.id
    : typeof (input as { id?: unknown })?.id === "string"
      ? String((input as { id: string }).id)
      : null;
  if (!parsed.success)
    return {
      id,
      end: { kind: "fail", fingerprint: "task input invalid", why: z.prettifyError(parsed.error) },
    };
  const t = parsed.data;
  const fail = (fingerprint: string, why = fingerprint) =>
    ({ id, end: { kind: "fail", fingerprint, why } }) as const;
  if (!d.tmux) return fail("tmux missing", "tmux is not installed: brew install tmux");
  if (!d.claude) return fail("claude missing", "the claude CLI is not on the PATH");
  const tmux = d.tmux;
  const claude = d.claude;
  const name = `task-${t.id}`;
  const taskDir = join(d.root, t.id);
  mkdirSync(join(taskDir, "bin"), { recursive: true, mode: 0o700 });
  // a killed earlier try's session: never two Claudes on one task
  if (tmux.has(name)) tmux.kill(name);
  for (const s of sweepTmux(tmux, pidAlive))
    d.log(`task ${t.id}: killed ${s}, its task child is gone`);
  const run = d.env.JOB_RUN || null;
  // this run's own result, written before a crash: it stands. Never a failed one: every try of a
  // run has the same id, so a retry would end on it with no browser (12-17: Red Bull, 3 strikes for 1 try)
  const prior = readResult(taskDir);
  if (prior && run && prior.run === run && prior.status !== "failed")
    return { id, end: { kind: "result", result: prior } };
  rmSync(resultFile(taskDir), { force: true });
  const mem = await d.memoryStop();
  if (mem) return { id, end: { kind: "glitch", why: `memory: ${mem}` } };
  const site = d.site ?? `scratch-${t.id}`;
  // what the last runs left, read before this run's session adds to it
  const memDir = memoryDir(d.resumeRoot, taskDir, t.resume);
  // resume dirs: a month untouched, nobody resumes it. Task dirs stay: compile-flow and portals read old journals
  if (t.resume) sweepOld(d.resumeRoot, d.now(), memDir);
  mkdirSync(memDir, { recursive: true, mode: 0o700 });
  const acts = journalOf(memDir);
  const stops = readStops(memDir);
  let browser: TaskBrowser;
  const began = d.now();
  try {
    browser = await d.open({ site, task: t, taskDir, memDir });
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).split("\n")[0] ?? "";
    return {
      id,
      end: {
        kind: "glitch",
        why: d.busy(err) ? `profile busy: ${msg}` : `chrome did not start: ${msg}`,
      },
    };
  }
  let ended = false;
  const cleanup = () => {
    if (ended) return;
    ended = true;
    try {
      tmux.kill(name);
    } catch {
      // gone already
    }
  };
  d.onStop?.(cleanup);
  const driven = await drive();
  // blocked on the machine's own line, moved to a proxy exit: the retry launches there (one proxy try per run)
  const done = driven.end.kind === "result" && driven.end.result.status === "done";
  const moved = driven.end.kind === "glitch" || done ? null : (d.moved?.(site, began) ?? null);
  const out = moved ? { id, end: { kind: "glitch", why: moved } as TaskEnd } : driven;
  // the next run's hand-off: how this one ended; a done task leaves nothing to resume
  const end = out.end;
  if (end.kind !== "glitch")
    addStop(memDir, {
      at: new Date(d.now()).toISOString(),
      status: end.kind === "result" ? end.result.status : "failed",
      why: end.kind === "result" ? (end.result.why ?? null) : end.why,
    });
  if (end.kind === "result" && end.result.status === "done") clearMemory(memDir, taskDir);
  return out;

  async function drive(): Promise<{ id: string | null; end: TaskEnd }> {
    try {
      const handoff = handoffText({
        acts,
        stops,
        once: readOnce(memDir),
        restored: browser.resumed?.restored ?? null,
        url: browser.resumed?.url ?? null,
      });
      const promptFile = join(taskDir, "prompt.md");
      writeFileSync(
        promptFile,
        promptText(t, { site, port: browser.port, skill: d.skill, handoff }),
      );
      const bin = join(taskDir, "bin");
      writeFileSync(join(bin, "autobrowse"), shimText(d.cli), { mode: 0o755 });
      const script = join(taskDir, "run.sh");
      writeFileSync(
        script,
        runScript({
          argv: claudeArgv(claude, promptFile, t.id, t.tools.commands, t.claude),
          bin,
          env: {
            AUTOBROWSE_TASK_DIR: taskDir,
            AUTOBROWSE_TASK_PORT: String(browser.port),
            AUTOBROWSE_TASK_RUN: run ?? "",
          },
          unset: claudeEnvNames(d.env),
        }),
        { mode: 0o700 },
      );
      tmux.start(name, d.root, script);
      if (!tmux.has(name)) return fail("tmux session did not start");
      browser.terminal?.(name);
      d.log(
        `task ${t.id}: claude in tmux session ${name} (tmux attach -t ${name}); browser on port ${browser.port}`,
      );
      const startedAt = d.now();
      let waitedMs = 0;
      let lastAsk: { why: string; at: number } | null = null;
      let noteAt: number | null = null;
      let trusted = false;
      for (;;) {
        await d.sleep(d.pollMs ?? 1_000);
        const now = d.now();
        if (!trusted && now - startedAt < 60_000) trusted = acceptTrust(tmux, name);
        const result = readResult(taskDir);
        if (result) return { id, end: { kind: "result", result } };
        if (browser.closed()) return fail("chrome closed mid-task");
        if (!tmux.has(name)) return fail("claude ended without finish");
        const ask = browser.humanAsk();
        if (lastAsk && ask?.at !== lastAsk.at) waitedMs += now - lastAsk.at;
        lastAsk = ask;
        const next = tick({
          now,
          startedAt,
          waitedMs,
          ask,
          budgetMin: t.budget.min,
          humanWaitMin: t.humanWaitMin,
          timeoutMin: d.timeoutMin,
          noteAt,
        });
        if (next === "go") continue;
        if (next === "note") {
          noteAt = now;
          // Escape stops a turn in flight and shuts a dialog; then the note is sent as a message
          tmux.keys(name, ["Escape"]);
          tmux.keys(name, [stopNote(t.budget.min)], true);
          tmux.keys(name, ["Enter"]);
          d.log(`task ${t.id}: budget spent, stop note sent`);
          continue;
        }
        return { id, end: { kind: "result", result: next } };
      }
    } finally {
      browser.terminal?.(null);
      cleanup();
      await browser.close().catch(() => undefined);
    }
  }
}
