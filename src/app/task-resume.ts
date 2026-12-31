/**
 * A task's retry picks up where the last run stopped (designs/2026-12-10-task-resume.md): the
 * journal kept per resume key, the page's fields filled again, and the hand-off block the fresh
 * Claude session reads. Pure parts; cli-task.ts and task.ts wire them.
 */
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { describe } from "../compiler/structure.js";
import { readJournal } from "../explore/journal.js";
import { onlyLooked } from "../recorder/scripts.js";
import type { Action, LocatorHints } from "../recorder/types.js";
import type { SendRecord } from "../sites/send-journal.js";

export const JOURNAL = "journal.jsonl";
/** A done task's journal, in its task dir: the record careers' compile reads. Never resumed. */
export const TRACE = "trace.jsonl";
export const STOPS = "stops.jsonl";
/** The once records (`explore/once`), one file per act id. */
export const SENDS = "sends";
const LAST_ACTS = 10;
const VALUE_MAX = 60;

/** Where a task's memory lives: per resume key when the caller names one, else the task dir. */
export const memoryDir = (resumeRoot: string, taskDir: string, key: string | undefined): string =>
  key ? join(resumeRoot, key) : taskDir;

/** A command the explore session runs to fill a field again. */
export type RestoreCmd =
  | { cmd: "fill"; hints: LocatorHints; value: string }
  | { cmd: "place"; hints: LocatorHints; secret: string }
  | { cmd: "select"; hints: LocatorHints; value: string };

const pageOf = (u: string | undefined): string => {
  try {
    const x = new URL(u ?? "");
    return x.origin + x.pathname;
  } catch {
    return u ?? "";
  }
};
/**
 * Forms that keep no draft: a later page opened cold has none of page one's fields, and its Submit
 * sends nothing (12-17: SmartRecruiters, 3 runs). Each gives its first page's address, else null.
 */
const NO_DRAFT: ((u: URL) => string | null)[] = [
  (u) => {
    if (u.hostname !== "jobs.smartrecruiters.com") return null;
    const m = /^(\/oneclick-ui\/company\/[^/]+\/publication\/[^/]+)\/./.exec(u.pathname);
    return m ? `${u.origin}${m[1]}${u.search}` : null;
  },
];
const firstPage = (url: string | undefined): string | null => {
  if (!url || !URL.canParse(url)) return null;
  const u = new URL(url);
  for (const f of NO_DRAFT) {
    const first = f(u);
    if (first) return first;
  }
  return null;
};

/** A click or a key may change the screen (a step of a one-URL form): the tail starts after it. */
const MOVES = new Set<Action["kind"]>(["navigate", "click", "submit", "press"]);

/**
 * The page the journal ended on, and the fields filled there since the screen last changed, as
 * commands: the last value per field. A value hidden as typed with no secret name cannot come back.
 */
export function restorePlan(acts: readonly Action[]): {
  url: string | null;
  cmds: RestoreCmd[];
  lost: string[];
} {
  const last = acts.at(-1);
  if (!last) return { url: null, cmds: [], lost: [] };
  const first = firstPage(last.url);
  if (first) return { url: first, cmds: [], lost: [] };
  const here = pageOf(last.url);
  let i = acts.length;
  while (i > 0) {
    const a = acts[i - 1] as Action;
    if (MOVES.has(a.kind) || pageOf(a.url) !== here) break;
    i--;
  }
  const byField = new Map<string, RestoreCmd>();
  const lost: string[] = [];
  for (const a of acts.slice(i)) {
    const key = "target" in a && a.target ? JSON.stringify(a.target) : null;
    if (!key || !("target" in a) || !a.target) continue;
    const hints = clean(a.target);
    if (a.kind === "input") {
      if (a.secret) byField.set(key, { cmd: "place", hints, secret: a.secret });
      else if (!a.redacted) byField.set(key, { cmd: "fill", hints, value: a.value });
      else {
        byField.delete(key);
        lost.push(describe(a.target));
      }
    } else if (a.kind === "select") byField.set(key, { cmd: "select", hints, value: a.value });
  }
  return { url: last.url ?? null, cmds: [...byField.values()], lost };
}

const clean = (h: LocatorHints): LocatorHints =>
  Object.fromEntries(Object.entries(h).filter(([, v]) => v !== undefined)) as LocatorHints;

/** How the restore went: the fields filled again, and where it stopped. */
export interface Restored {
  done: string[];
  /** The field it stopped at and why; the rest after it stay as the page has them. */
  stopped: { field: string; why: string } | null;
  lost: string[];
}

/** Run the plan's commands in order; the first that fails stops it. */
export async function restore(
  plan: { cmds: RestoreCmd[]; lost: string[] },
  exec: (c: RestoreCmd) => Promise<unknown>,
): Promise<Restored> {
  const done: string[] = [];
  for (const c of plan.cmds) {
    try {
      await exec(c);
      done.push(describe(c.hints));
    } catch (err) {
      const why = (err instanceof Error ? err.message : String(err)).split("\n")[0] ?? "";
      return {
        done,
        stopped: { field: describe(c.hints), why: why.slice(0, 200) },
        lost: plan.lost,
      };
    }
  }
  return { done, stopped: null, lost: plan.lost };
}

/** One run's end, kept for the next run's hand-off. */
export interface Stop {
  at: string;
  status: string;
  why: string | null;
}

export function addStop(dir: string, s: Stop): void {
  appendFileSync(join(dir, STOPS), `${JSON.stringify(s)}\n`, { mode: 0o600 });
}

export function readStops(dir: string): Stop[] {
  const f = join(dir, STOPS);
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8")
    .split("\n")
    .flatMap((l) => {
      try {
        return l.trim() ? [JSON.parse(l) as Stop] : [];
      } catch {
        return [];
      }
    });
}

/** The once records in a memory dir. */
export function readOnce(dir: string): SendRecord[] {
  const d = join(dir, SENDS);
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => {
      try {
        return [JSON.parse(readFileSync(join(d, f), "utf8")) as SendRecord];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/**
 * A done task leaves nothing to resume: its journal moves to the task dir as `trace.jsonl`; its once
 * records stay, so no rerun sends twice.
 */
export function clearMemory(dir: string, taskDir: string): void {
  if (existsSync(join(dir, JOURNAL))) renameSync(join(dir, JOURNAL), join(taskDir, TRACE));
  for (const f of [`${JOURNAL}.run`, `${JOURNAL}.code`, STOPS])
    rmSync(join(dir, f), { force: true });
}

const short = (v: string): string => (v.length > VALUE_MAX ? `${v.slice(0, VALUE_MAX)}…` : v);

/** One act as a line: what was done to what. Secrets by name only. */
export function actLine(a: Action): string {
  const on = "target" in a && a.target ? `"${short(describe(a.target))}"` : "";
  switch (a.kind) {
    case "navigate":
      return `open ${a.url}`;
    case "input":
      return a.secret
        ? `place ${on} ← ${a.secret}`
        : `fill ${on} = ${a.redacted ? "(hidden)" : JSON.stringify(short(a.value))}`;
    case "select":
      return `select ${on} = ${JSON.stringify(short(a.value))}`;
    case "upload":
      return `upload ${on} ${a.files.map((f) => f.split("/").at(-1)).join(", ")}`;
    case "press":
      return `press ${a.key} on ${on}`;
    case "read":
      return `read ${on} as ${a.as}`;
    case "note":
      return `note: ${short(a.text)}`;
    default:
      return `${a.kind}${on ? ` ${on}` : ""}`;
  }
}

/**
 * The block a retry's prompt carries (R4): the page now, what was filled again, one-time acts
 * that may have gone out, the last stops, the last acts. Null on a first run.
 */
export function handoffText(o: {
  acts: readonly Action[];
  stops: readonly Stop[];
  once: readonly SendRecord[];
  restored: Restored | null;
  url: string | null;
}): string | null {
  if (!o.acts.length && !o.stops.length && !o.once.length) return null;
  const lines = ["## Where the last run stopped", ""];
  const ran = `This task ran before (${o.acts.length} acts).`;
  lines.push(
    o.url && firstPage(o.acts.at(-1)?.url) === o.url
      ? `${ran} This site keeps no draft, so the browser is open on the form's first page: ${o.url}. Fill every page again, the files too. The sign-in cookies are kept.`
      : `${ran} The browser is open on the page it ended on${o.url ? `: ${o.url}` : ""}. The sign-in cookies are kept. Go on from here; never start over.`,
  );
  const stops = o.stops.slice(-3);
  if (stops.length) {
    lines.push("", "Earlier runs ended (newest last):");
    for (const s of stops) lines.push(`- ${s.at.slice(0, 16)} ${s.status}: ${s.why ?? "(no why)"}`);
    lines.push("The goal and inputs above carry William's answer to the last one.");
  }
  const r = o.restored;
  if (r && (r.done.length || r.stopped || r.lost.length)) {
    lines.push("");
    if (r.done.length)
      lines.push(`Filled again on this page: ${r.done.map((d) => `"${d}"`).join(", ")}.`);
    if (r.stopped)
      lines.push(
        `Stopped at "${r.stopped.field}" (${r.stopped.why}): the fields after it are as the page has them.`,
      );
    if (r.lost.length)
      lines.push(`Hidden as typed, not filled again: ${r.lost.map((d) => `"${d}"`).join(", ")}.`);
  }
  const open = o.once.filter((s) => s.submitted && s.verdict?.verdict !== "not_sent");
  if (open.length) {
    lines.push("", "One-time acts that may have gone out:");
    for (const s of open)
      lines.push(
        `- ${s.key} (${s.path} at ${s.startedAt.slice(0, 16)}): ${s.verdict?.verdict === "sent" ? "it went out" : "no answer was seen"}`,
      );
    lines.push(
      'Check before you send again: the page, the site\'s own list, inputs.confirmations. Sent: finish done. Not sent: the same command with "resend": true.',
    );
  }
  if (o.acts.length) {
    // a script that only looked says nothing about what was done
    const acts = o.acts.filter((a) => !onlyLooked(a));
    lines.push("", `The last ${Math.min(LAST_ACTS, acts.length)} acts:`);
    for (const a of acts.slice(-LAST_ACTS)) lines.push(`- ${actLine(a)}`);
  }
  lines.push(
    "",
    "Look at the page first (aria). If it is not what these lines say (signed out, a new form), go on from where you are.",
  );
  return lines.join("\n");
}

/** The journal of a memory dir, for the hand-off. */
export const journalOf = (dir: string): Action[] => readJournal(join(dir, JOURNAL));

/** Resume dirs untouched this long go (a posting never retried). Task dirs are kept (trace for compile and analytics). */
export const KEEP_DIRS_MS = 30 * 24 * 3_600_000;

/** Remove each dir under `root` whose newest top-level entry is older than `keepMs`, but `skip`. Never throws. */
export function sweepOld(root: string, now: number, skip: string, keepMs = KEEP_DIRS_MS): number {
  let gone = 0;
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return 0;
  }
  for (const name of names) {
    const dir = join(root, name);
    if (dir === skip) continue;
    try {
      if (!statSync(dir).isDirectory()) continue;
      const newest = Math.max(
        statSync(dir).mtimeMs,
        ...readdirSync(dir).map((f) => statSync(join(dir, f)).mtimeMs),
      );
      if (now - newest < keepMs) continue;
      rmSync(dir, { recursive: true, force: true });
      gone++;
    } catch {
      // gone already, or in use
    }
  }
  return gone;
}
