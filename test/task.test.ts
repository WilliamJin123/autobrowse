import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type TaskWiring, taskSecrets } from "../src/app/cli-task.js";
import {
  acceptTrust,
  claudeArgv,
  claudeEnvNames,
  exitOf,
  finishTask,
  launcherOf,
  promptText,
  readResult,
  runTask,
  STOP_GRACE_MS,
  shimText,
  sweepTmux,
  type TaskBrowser,
  type TaskDeps,
  type Tmux,
  taskSchema,
  tick,
} from "../src/app/task.js";
import { startExplore } from "../src/explore/server.js";

const MIN = 60_000;
const task = (o: Record<string, unknown> = {}) =>
  JSON.stringify({ id: "t1", goal: "read the title", ...o });

describe("the task (zod)", () => {
  it("fills the defaults", () => {
    const t = taskSchema(60).parse({ id: "a-1_B", goal: "g" });
    expect(t).toEqual({
      id: "a-1_B",
      goal: "g",
      inputs: {},
      budget: { min: 30 },
      tools: { signIn: true, codes: null, signup: null, allowDomains: [], commands: [] },
      retry: "once",
      humanWaitMin: 15,
      claude: {},
    });
  });
  it("holds budget.min + humanWaitMin to timeoutMin - 5", () => {
    expect(
      taskSchema(60).safeParse({ id: "a", goal: "g", budget: { min: 40 }, humanWaitMin: 15 })
        .success,
    ).toBe(true);
    expect(
      taskSchema(60).safeParse({ id: "a", goal: "g", budget: { min: 41 }, humanWaitMin: 15 })
        .success,
    ).toBe(false);
    // the defaults (30 + 15) need timeoutMin 50
    expect(taskSchema(49).safeParse({ id: "a", goal: "g" }).success).toBe(false);
    expect(taskSchema(50).safeParse({ id: "a", goal: "g" }).success).toBe(true);
  });
  it("refuses an id that is no dir or tmux name, unknown fields, a bad inbox", () => {
    for (const id of ["a.b", "a:b", "a/b", "", "x".repeat(65)])
      expect(taskSchema(60).safeParse({ id, goal: "g" }).success).toBe(false);
    expect(taskSchema(60).safeParse({ id: "a", goal: "g", site: "x" }).success).toBe(false);
    expect(taskSchema(60).safeParse({ id: "a", goal: "g", tools: { codes: "nope" } }).success).toBe(
      false,
    );
    expect(taskSchema(60).safeParse({ id: "a", goal: "g", retry: "always" }).success).toBe(false);
  });
});

describe("the exit table", () => {
  it("known ends exit 0 with job:result last", () => {
    for (const status of ["done", "failed", "needs-human", "budget"] as const) {
      const { code, lines } = exitOf(
        { kind: "result", result: { status, output: { title: "x" }, run: "r1" } },
        "t1",
      );
      expect(code).toBe(0);
      const last = lines.at(-1) as string;
      expect(last.startsWith("job:result ")).toBe(true);
      const got = JSON.parse(last.slice("job:result ".length));
      expect(got).toEqual({ id: "t1", status, output: { title: "x" } });
    }
  });
  it("a glitch exits 75 with a retry-after; any other failure 1 with a fingerprint", () => {
    expect(exitOf({ kind: "glitch", why: "profile busy: x" }, "t1")).toEqual({
      code: 75,
      lines: ["profile busy: x", "job:retry-after 120"],
    });
    expect(
      exitOf({ kind: "fail", fingerprint: "tmux missing", why: "brew install tmux" }, "t1"),
    ).toEqual({
      code: 1,
      lines: ["brew install tmux", "job:fingerprint tmux missing"],
    });
  });
  it("cuts a long output under the host's tail", () => {
    const { lines } = exitOf(
      { kind: "result", result: { status: "done", output: "x".repeat(9_000) } },
      "t1",
    );
    expect((lines.at(-1) as string).length).toBeLessThan(4_000);
  });
});

describe("cmd finish", () => {
  const dir = mkdtempSync(join(tmpdir(), "task-finish-"));
  const env = { AUTOBROWSE_TASK_DIR: dir, AUTOBROWSE_TASK_RUN: "r9" };
  it("writes the result file with the run", () => {
    finishTask(env, '{"status":"done","output":{"title":"Example Domain"}}');
    expect(readResult(dir)).toEqual({
      status: "done",
      output: { title: "Example Domain" },
      run: "r9",
    });
  });
  it("refuses outside a task, a bad status, extra fields, a big output, no JSON", () => {
    expect(() => finishTask({}, '{"status":"done"}')).toThrow(/only inside an autobrowse task/);
    expect(() => finishTask(env, '{"status":"budget"}')).toThrow(/finish:/);
    expect(() => finishTask(env, '{"status":"done","x":1}')).toThrow(/finish:/);
    expect(() =>
      finishTask(env, JSON.stringify({ status: "done", output: "x".repeat(3_001) })),
    ).toThrow(/3000 at most/);
    expect(() => finishTask(env, "done")).toThrow(/one JSON object/);
    expect(() => finishTask(env, '{"status":"needs-human"}')).toThrow(/needs a "why"/);
    expect(() => finishTask(env, '{"status":"failed","why":" "}')).toThrow(/needs a "why"/);
  });
});

describe("the clocks", () => {
  const base = {
    startedAt: 0,
    waitedMs: 0,
    ask: null,
    budgetMin: 30,
    humanWaitMin: 15,
    timeoutMin: 60,
    noteAt: null,
  };
  it("the budget counts work only; the stop note, then the end 2 min later", () => {
    expect(tick({ ...base, now: 29 * MIN })).toBe("go");
    expect(tick({ ...base, now: 30 * MIN })).toBe("note");
    // 10 min of person wait: the budget runs 10 min later
    expect(tick({ ...base, now: 35 * MIN, waitedMs: 10 * MIN })).toBe("go");
    expect(tick({ ...base, now: 35 * MIN, ask: { why: "w", at: 25 * MIN } })).toBe("go");
    expect(tick({ ...base, now: 31 * MIN, noteAt: 30 * MIN })).toBe("go");
    expect(tick({ ...base, now: 30 * MIN + STOP_GRACE_MS, noteAt: 30 * MIN })).toMatchObject({
      status: "budget",
      budget: "budget.min",
    });
  });
  it("no answer in humanWaitMin ends needs-human; the whole run ends before the host's kill", () => {
    expect(tick({ ...base, now: 20 * MIN, ask: { why: "a code", at: 5 * MIN } })).toEqual({
      status: "needs-human",
      why: "a code",
    });
    expect(tick({ ...base, now: 57 * MIN, waitedMs: 50 * MIN })).toMatchObject({
      status: "budget",
      budget: "timeoutMin",
    });
  });
});

describe("Claude's session", () => {
  it("drives the browser only: Sonnet medium, permissions bypassed, Bash and Read, the cmd prefix, no MCP, safe mode", () => {
    const a = claudeArgv("/bin/claude", "/x/prompt.md", "t1");
    expect(a[1]).toMatch(/^Read \/x\/prompt\.md/);
    expect(a.slice(2)).toEqual([
      "--model",
      "claude-sonnet-5-5",
      "--effort",
      "medium",
      "--name",
      "task-t1",
      "--permission-mode",
      "bypassPermissions",
      "--tools",
      "Bash,Read",
      "--allowedTools",
      "Bash(autobrowse cmd:*),Read",
      "--strict-mcp-config",
      "--safe-mode",
    ]);
    const own = claudeArgv("/bin/claude", "/x/prompt.md", "t1", [
      { run: "node /c/tools/answer.mjs --bank", use: "the answer bank" },
    ]);
    expect(own[own.indexOf("--allowedTools") + 1]).toBe(
      "Bash(autobrowse cmd:*),Bash(node /c/tools/answer.mjs --bank:*),Read",
    );
    // the task's own launch wins over the defaults; the tool set does not move
    const mine = claudeArgv("/bin/claude", "/x/prompt.md", "t1", [], {
      model: "opus",
      resume: "s1",
    });
    expect(mine[mine.indexOf("--model") + 1]).toBe("opus");
    expect(mine[mine.indexOf("--resume") + 1]).toBe("s1");
    expect(mine[mine.indexOf("--tools") + 1]).toBe("Bash,Read");
    expect(
      claudeEnvNames({
        CLAUDECODE: "1",
        CLAUDE_CODE_SESSION_ID: "s",
        CLAUDE_CONFIG_DIR: "d",
        HOME: "h",
        AI_AGENT: "x",
        ANTHROPIC_BASE_URL: "u",
      }),
    ).toEqual(["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "AI_AGENT", "ANTHROPIC_BASE_URL"]);
  });
  it("names the caller's commands in the prompt", () => {
    const t = taskSchema(60).parse({
      id: "t1",
      goal: "g",
      tools: { commands: [{ run: "node /c/tools/answer.mjs --bank", use: "the answer bank" }] },
    });
    const p = promptText(t, { site: "s", port: 1, skill: "/k.md" });
    expect(p).toContain("- `node /c/tools/answer.mjs --bank …`: the answer bank");
    expect(p).toContain("Only `autobrowse cmd …`, the commands below and Read work here.");
  });

  it("answers the folder trust prompt yes (its default is No)", () => {
    const sent: string[][] = [];
    let pane = " ❯ No, exit\n   Yes, I trust this folder\n";
    const tmux = {
      capture: () => pane,
      keys: (_n: string, k: string[]) => sent.push(k),
    } as unknown as Tmux;
    expect(acceptTrust(tmux, "task-t1")).toBe(false);
    pane = "   No, exit\n ❯ Yes, I trust this folder\n";
    expect(acceptTrust(tmux, "task-t1")).toBe(false);
    expect(sent).toEqual([["Down"], ["Enter"]]);
    pane = "❯ Read /x/prompt.md and do the task in it.";
    expect(acceptTrust(tmux, "task-t1")).toBe(true);
  });
});

/** A fake tmux, browser and clock: one step of `sleep` is one poll. */
function rig(o: { env?: Record<string, string>; script?: (r: Rig) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), "task-run-"));
  const r: Rig = {
    root,
    now: 0,
    sessions: new Set<string>(),
    keys: [],
    opened: 0,
    closed: false,
    ask: null,
    order: [],
    script: o.script ?? (() => undefined),
  };
  const tmux: Tmux = {
    has: (n) => r.sessions.has(n),
    start: (n) => {
      r.order.push("claude");
      r.sessions.add(n);
    },
    kill: (n) => void r.sessions.delete(n),
    capture: () => "❯ ",
    keys: (_n, k) => void r.keys.push(k.join(" ")),
  };
  const browser: TaskBrowser = {
    port: 9555,
    humanAsk: () => r.ask,
    closed: () => r.closed,
    close: async () => {
      r.closed = true;
    },
  };
  const deps: TaskDeps = {
    env: o.env ?? {},
    root,
    resumeRoot: join(root, "resume"),
    tmux,
    claude: "/bin/claude",
    timeoutMin: 60,
    site: null,
    cli: { node: "/bin/node", args: ["cli.js"], cwd: "/w", launcher: null },
    skill: "/s/explore.md",
    now: () => r.now,
    sleep: async () => {
      r.now += 10_000;
      r.script(r);
    },
    memoryStop: async () => null,
    open: async () => {
      r.order.push("chrome");
      r.opened++;
      return browser;
    },
    busy: (err) => err instanceof Error && err.name === "ProfileBusy",
    log: () => undefined,
  };
  return { r, deps };
}
interface Rig {
  root: string;
  now: number;
  sessions: Set<string>;
  keys: string[];
  opened: number;
  closed: boolean;
  ask: { why: string; at: number } | null;
  order: string[];
  script: (r: Rig) => void;
}

describe("the session's own autobrowse", () => {
  it("a checkout runs its launcher, with the task child's node first; an install runs its CLI", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const launcher = launcherOf(join(root, "src", "app", "cli.ts"));
    expect(launcher).toBe(join(root, "bin", "autobrowse"));
    expect(launcherOf(join(root, "dist", "app", "cli.js"))).toBeNull();

    const dir = mkdtempSync(join(tmpdir(), "task-shim-"));
    try {
      const shim = join(dir, "autobrowse");
      const cli = { node: process.execPath, args: ["cli.ts"], cwd: dir, launcher };
      writeFileSync(shim, shimText(cli), { mode: 0o755 });
      // no node on this PATH but the shim's, and no session: the fast path's own answer, nothing booted
      const r = spawnSync(shim, ["cmd", '{"cmd":"aria"}', "--port", "1"], {
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", HOME: dir, TMPDIR: dir },
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/^no explore session on 1:/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a task run", () => {
  it("Chrome, then Claude; finish ends it; tmux and Chrome close", async () => {
    const { r, deps } = rig({
      env: { JOB_RUN: "run1", JOB_ATTEMPT: "1" },
      script: (r) => {
        if (r.now === 30_000)
          finishTask(
            { AUTOBROWSE_TASK_DIR: join(r.root, "t1"), AUTOBROWSE_TASK_RUN: "run1" },
            '{"status":"done","output":"Example Domain"}',
          );
      },
    });
    const { id, end } = await runTask(task(), deps);
    expect(id).toBe("t1");
    expect(end).toEqual({
      kind: "result",
      result: { status: "done", output: "Example Domain", run: "run1" },
    });
    expect(r.order).toEqual(["chrome", "claude"]);
    expect(r.sessions.size).toBe(0);
    expect(r.closed).toBe(true);
    const run = readFileSync(join(r.root, "t1", "run.sh"), "utf8");
    expect(run).toMatch(/export AUTOBROWSE_TASK_PORT='9555'/);
    expect(run).toMatch(/--permission-mode' 'bypassPermissions'/);
    expect(readFileSync(join(r.root, "t1", "prompt.md"), "utf8")).toMatch(/Goal: read the title/);
    expect(readFileSync(join(r.root, "t1", "bin", "autobrowse"), "utf8")).toMatch(
      /exec '\/bin\/node' 'cli.js' "\$@"/,
    );
  });

  it("a site that blocked the home line and moved to a proxy exit ends as a glitch: a retry, no strike", async () => {
    const finish = (status: string) => (r: Rig) => {
      if (r.now === 30_000)
        finishTask(
          { AUTOBROWSE_TASK_DIR: join(r.root, "t1"), AUTOBROWSE_TASK_RUN: "run1" },
          `{"status":"${status}","why":"blocked"}`,
        );
    };
    const seen: Array<[string, number]> = [];
    const moved = (site: string, since: number) => {
      seen.push([site, since]);
      return "blocked on this machine's line (http-403); the next launch goes through resi";
    };
    const failed = rig({ env: { JOB_RUN: "run1" }, script: finish("failed") });
    const { end } = await runTask(task(), { ...failed.deps, site: "acme", moved });
    expect(end).toEqual({
      kind: "glitch",
      why: "blocked on this machine's line (http-403); the next launch goes through resi",
    });
    expect(seen).toEqual([["acme", 0]]);
    expect(exitOf(end, "t1").code).toBe(75);
    // done stands; no move: the agent's own end
    const done = rig({ env: { JOB_RUN: "run1" }, script: finish("done") });
    expect((await runTask(task(), { ...done.deps, moved })).end.kind).toBe("result");
    const plain = rig({ env: { JOB_RUN: "run1" }, script: finish("failed") });
    expect((await runTask(task(), { ...plain.deps, moved: () => null })).end).toMatchObject({
      kind: "result",
      result: { status: "failed" },
    });
  });

  it("a retry under the same resume key: a new task id, the last stop in the prompt; done clears it", async () => {
    const finishWith = (id: string, json: string) => (r: Rig) => {
      if (r.now === 20_000) finishTask({ AUTOBROWSE_TASK_DIR: join(r.root, id) }, json);
    };
    const first = rig({
      script: finishWith("p-x-1", '{"status":"needs-human","why":"which start date?"}'),
    });
    const mem = join(first.r.root, "resume", "p-x");
    first.deps.open = async ({ memDir }) => {
      expect(memDir).toBe(mem);
      writeFileSync(
        join(memDir, "journal.jsonl"),
        `${JSON.stringify({ kind: "navigate", t: 0, url: "https://a.test/apply" })}\n`,
      );
      return { port: 1, humanAsk: () => null, closed: () => false, close: async () => undefined };
    };
    await runTask(task({ id: "p-x-1", resume: "p-x" }), first.deps);
    expect(readFileSync(join(mem, "stops.jsonl"), "utf8")).toMatch(/which start date\?/);

    const second = rig({ script: finishWith("p-x-2", '{"status":"done"}') });
    second.deps.resumeRoot = join(first.r.root, "resume");
    await runTask(task({ id: "p-x-2", resume: "p-x" }), second.deps);
    const prompt = readFileSync(join(second.r.root, "p-x-2", "prompt.md"), "utf8");
    expect(prompt).toMatch(/## Where the last run stopped/);
    expect(prompt).toMatch(/needs-human: which start date\?/);
    expect(prompt).toMatch(/- open https:\/\/a.test\/apply/);
    expect(existsSync(join(mem, "journal.jsonl"))).toBe(false);
    expect(existsSync(join(mem, "stops.jsonl"))).toBe(false);
    // the record stays with the run: careers' compile learns the site from it
    expect(readFileSync(join(second.r.root, "p-x-2", "trace.jsonl"), "utf8")).toMatch(/a.test/);
  });

  it("safe: a retry runs", async () => {
    const { r, deps } = rig({
      env: { JOB_RUN: "run3", JOB_ATTEMPT: "2" },
      script: (r) => r.sessions.clear(),
    });
    const { end } = await runTask(task({ retry: "safe" }), deps);
    expect(r.opened).toBe(1);
    expect(end).toEqual({
      kind: "fail",
      fingerprint: "claude ended without finish",
      why: "claude ended without finish",
    });
  });

  it("a result this run wrote before a crash stands; another run's is dropped", async () => {
    const { r, deps } = rig({ env: { JOB_RUN: "run4", JOB_ATTEMPT: "2" } });
    mkdirSync(join(r.root, "t1"), { recursive: true });
    finishTask(
      { AUTOBROWSE_TASK_DIR: join(r.root, "t1"), AUTOBROWSE_TASK_RUN: "run4" },
      '{"status":"done","output":"sent"}',
    );
    expect((await runTask(task(), deps)).end).toMatchObject({
      result: { status: "done", run: "run4" },
    });
    expect(r.opened).toBe(0);
    const other = rig({ env: { JOB_RUN: "run5" }, script: (r) => r.sessions.clear() });
    const dir = join(other.r.root, "t1");
    mkdirSync(dir, { recursive: true });
    finishTask({ AUTOBROWSE_TASK_DIR: dir, AUTOBROWSE_TASK_RUN: "old" }, '{"status":"done"}');
    expect((await runTask(task(), other.deps)).end).toMatchObject({ kind: "fail" });
    expect(existsSync(join(dir, "result.json"))).toBe(false);
  });

  it("a retry of a run that finished failed works again: the old result is dropped", async () => {
    const { r, deps } = rig({
      env: { JOB_RUN: "run4", JOB_ATTEMPT: "2" },
      script: (r) => r.sessions.clear(),
    });
    const dir = join(r.root, "t1");
    mkdirSync(dir, { recursive: true });
    finishTask(
      { AUTOBROWSE_TASK_DIR: dir, AUTOBROWSE_TASK_RUN: "run4" },
      '{"status":"failed","why":"slow page"}',
    );
    expect((await runTask(task(), deps)).end).toMatchObject({ kind: "fail" });
    expect(r.opened).toBe(1);
    expect(existsSync(join(dir, "result.json"))).toBe(false);
  });

  it("ProfileBusy and a Chrome start failure exit 75; tmux missing exits 1", async () => {
    const busy = rig();
    busy.deps.open = async () => {
      throw Object.assign(new Error("x is open by pid 5"), { name: "ProfileBusy" });
    };
    const b = (await runTask(task(), busy.deps)).end;
    expect(b).toMatchObject({ kind: "glitch", why: expect.stringMatching(/^profile busy/) });
    expect(exitOf(b, "t1").code).toBe(75);
    const dead = rig();
    dead.deps.open = async () => {
      throw new Error("Chrome exited at launch");
    };
    expect((await runTask(task(), dead.deps)).end).toMatchObject({
      kind: "glitch",
      why: expect.stringMatching(/^chrome did not start/),
    });
    const mem = rig();
    mem.deps.memoryStop = async () => "memory critical";
    expect((await runTask(task(), mem.deps)).end.kind).toBe("glitch");
    const none = rig();
    none.deps.tmux = null;
    expect((await runTask(task(), none.deps)).end).toMatchObject({
      kind: "fail",
      fingerprint: "tmux missing",
    });
    expect(none.r.opened).toBe(0);
    expect((await runTask("{", rig().deps)).end).toMatchObject({
      fingerprint: "task input invalid",
    });
  });

  it("the budget: the stop note into the session, then the end 2 min later", async () => {
    const { r, deps } = rig();
    const { end } = await runTask(task({ budget: { min: 1 } }), deps);
    expect(r.keys[0]).toBe("Escape");
    expect(r.keys[1]).toMatch(/^STOP: the task's budget \(1 min\)/);
    expect(r.keys[2]).toBe("Enter");
    expect(end).toMatchObject({
      kind: "result",
      result: { status: "budget", budget: "budget.min" },
    });
    expect(r.now).toBeGreaterThanOrEqual(MIN + STOP_GRACE_MS);
  });

  it("a person step with no answer in humanWaitMin ends needs-human with the reason", async () => {
    const { r, deps } = rig({
      script: (r) => {
        if (r.now === 20_000) r.ask = { why: "the code on William's phone", at: r.now };
      },
    });
    const { end } = await runTask(task({ humanWaitMin: 2 }), deps);
    expect(end).toEqual({
      kind: "result",
      result: { status: "needs-human", why: "the code on William's phone" },
    });
    expect(r.keys).toEqual([]);
  });

  it("Chrome gone mid-task fails with a fingerprint", async () => {
    const { deps } = rig({
      script: (r) => {
        r.closed = true;
      },
    });
    expect((await runTask(task(), deps)).end).toMatchObject({
      kind: "fail",
      fingerprint: "chrome closed mid-task",
    });
  });
});

describe("cmd human on the explore session", () => {
  let dir: string;
  let port: number;
  let token: string;
  let done: Promise<void>;
  let humanAsk: () => { why: string; at: number } | null;
  const send = async (cmd: Record<string, unknown>) => {
    const r = await fetch(`http://127.0.0.1:${port}/`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(cmd),
    });
    return (await r.json()) as Record<string, unknown>;
  };
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "task-human-"));
    writeFileSync(join(dir, ".keep"), "");
    ({ done, token, port, humanAsk } = await startExplore({
      site: "scratch",
      port: 0,
      idleMinutes: 0,
      tokenFile: join(dir, "explore.token"),
      recordingsDir: join(dir, "recordings"),
      browser: {
        tier: "local",
        engine: "chromium",
        profilesDir: join(dir, "profiles"),
        artifactsDir: join(dir, "artifacts"),
        headless: true,
      },
    }));
  }, 30_000);
  afterAll(async () => {
    await send({ cmd: "close" }).catch(() => undefined);
    await done;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("asks till the next command; a wait for a note keeps it", async () => {
    expect(humanAsk()).toBeNull();
    expect(await send({ cmd: "human", why: "a code only William has" })).toMatchObject({
      ok: true,
      asked: "a code only William has",
    });
    expect(humanAsk()?.why).toBe("a code only William has");
    await send({ cmd: "waitNote", timeoutS: 1 });
    expect(humanAsk()?.why).toBe("a code only William has");
    await send({ cmd: "url" });
    expect(humanAsk()).toBeNull();
  });
});

// tmux 3.8 refuses "=name" as a set-option target (a pane); the task session must still lose its status line
describe("tmuxAt", () => {
  const bin = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"].find((b) =>
    existsSync(b),
  );
  it.skipIf(!bin)("starts the session with its status line off", async () => {
    const { spawnSync } = await import("node:child_process");
    const { tmuxAt } = await import("../src/app/cli-task.js");
    const n = `ab-test-${process.pid}`;
    const t = tmuxAt(bin as string);
    const dir = mkdtempSync(join(tmpdir(), "ab-tmux-"));
    writeFileSync(join(dir, "run.sh"), "sleep 10\n");
    t.start(n, dir, join(dir, "run.sh"));
    try {
      const out = spawnSync(bin as string, ["show-options", "-t", `=${n}:`, "status"], {
        encoding: "utf8",
      });
      expect(out.stdout.trim()).toBe("status off");
    } finally {
      t.kill(n);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("tools.signup", () => {
  const task = (signup: string | null) =>
    taskSchema(60).parse({ id: "a", goal: "g", tools: { signup } });
  const wiring = (stored: boolean) => {
    const asked: unknown[] = [];
    const w = {
      secrets: async (_site: string, o: { signup?: string }) => {
        asked.push(o);
        if (o.signup && stored)
          throw new Error("amazon already has a stored credential; sign in with it");
        return {};
      },
    } as unknown as TaskWiring;
    return { w, asked };
  };
  it("passes the address to the mint", async () => {
    const { w, asked } = wiring(false);
    await taskSecrets(w, "amazon", task("me@x.com"));
    expect(asked).toEqual([{ signup: "me@x.com" }]);
  });
  it("another address's login stored: signs in with it", async () => {
    const { w, asked } = wiring(true);
    await taskSecrets(w, "amazon", task("me@x.com"));
    expect(asked).toEqual([{ signup: "me@x.com" }, {}]);
  });
  it("no signup: no mint", async () => {
    const { w, asked } = wiring(false);
    await taskSecrets(w, "amazon", task(null));
    expect(asked).toEqual([{}]);
  });
});

describe("sessions a killed task child left", () => {
  it("go when their owner is dead; a live owner's and an unowned one stay", () => {
    const killed: string[] = [];
    const tmux = {
      owned: () => [
        { name: "task-a", owner: 11 },
        { name: "task-b", owner: 22 },
        { name: "task-c", owner: null },
      ],
      kill: (n: string) => void killed.push(n),
    } as unknown as Tmux;
    expect(sweepTmux(tmux, (pid) => pid === 22)).toEqual(["task-a"]);
    expect(killed).toEqual(["task-a"]);
  });
});
