/**
 * The worker runs this checkout, and durable's host starts it again when it exits
 * (durable `deploy/mac/host.json`, `workers`). So a deploy is: see a new commit, check that it
 * loads, exit. Why: decisions/2026-12-21-worker-under-durables-host.md.
 * - Only a committed tree on `main` ships: edits under SHIPPED hold it until they land.
 * - A commit that does not load never replaces the running worker; #ops hears of it once. It is
 *   tried again every 10 minutes: the cause can be outside the commit (a setting, a network).
 * - No pull: commits are made in this checkout.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const RETRY_MS = 10 * 60_000;
const SHIPPED = ["src", "package.json", "pnpm-lock.yaml"];

export interface UpdateDeps {
  /** Runs a command in the checkout; rejects on a non-zero exit. */
  run: (cmd: string, args: string[]) => Promise<string>;
  /** Loads the worker at the checkout's code and exits; rejects when it cannot. */
  loads: () => Promise<unknown>;
  /** True on a metered network: a restart (Chrome) waits for wifi. */
  held: () => Promise<boolean>;
  exit: () => void;
  say: (msg: string, extra?: Record<string, unknown>) => void;
  /** A commit was refused: a person has to look. */
  alert: (text: string) => Promise<void>;
  /** The clock, in ms; a test sets it. */
  now?: () => number;
}

/** Each call looks once. The first remembers the commit this worker runs. */
export function selfUpdate(d: UpdateDeps): () => Promise<void> {
  let runs: string | undefined;
  let told: string | undefined;
  let refused: { head: string; at: number } | undefined;
  const now = d.now ?? Date.now;
  let busy = false;
  const same = (...args: string[]) =>
    d.run("git", ["diff", "--quiet", ...args]).then(
      () => true,
      () => false,
    );
  const look = async () => {
    const head = (await d.run("git", ["rev-parse", "HEAD"])).trim();
    runs ??= head;
    if (head === runs) return;
    const again = refused?.head === head;
    if (again && refused && now() - refused.at < RETRY_MS) return;
    if ((await d.run("git", ["symbolic-ref", "--short", "HEAD"])).trim() !== "main") return;
    const commit = head.slice(0, 8);
    if (await same(runs, head, "--", ...SHIPPED)) {
      runs = head;
      return;
    }
    if (!(await same("HEAD", "--", ...SHIPPED))) {
      if (told !== head) d.say("update waits: uncommitted edits in the checkout", { commit });
      told = head;
      return;
    }
    if (await d.held()) return;
    try {
      if (!(await same(runs, head, "--", "pnpm-lock.yaml")))
        await d.run("pnpm", ["install", "--frozen-lockfile"]);
      await d.loads();
    } catch (err) {
      refused = { head, at: now() };
      const why = String((err as { stderr?: string }).stderr || (err as Error).message);
      d.say("update refused: the commit does not load", { commit, why: why.slice(-1_000) });
      if (again) return;
      await d.alert(`autobrowse worker: ${commit} does not load, still on ${runs.slice(0, 8)}`);
      return;
    }
    d.say("update: restarting on the new commit", { commit });
    d.exit();
  };
  return async () => {
    if (busy) return;
    busy = true;
    await look()
      .catch((err) => d.say("update check failed", { why: (err as Error).message }))
      .finally(() => {
        busy = false;
      });
  };
}

/** `run` in a folder, with a limit: a hung git or pnpm never blocks the next look for good. */
export const runIn =
  (cwd: string): UpdateDeps["run"] =>
  async (cmd, args) =>
    (await promisify(execFile)(cmd, args, { cwd, timeout: 300_000, maxBuffer: 8 << 20 })).stdout;
