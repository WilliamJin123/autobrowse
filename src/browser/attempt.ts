/**
 * Which durable call a browser run belongs to. Restate retries a step by
 * running it again, and an interrupted run has closed its browser, so the
 * flow replays from its start: the page state is gone. What must not replay
 * is an irreversible act that already went through (a post, a token made, a
 * payment). It is written down under the call's key as it starts and again
 * once it succeeds; a retry of the same call stops at either mark and asks a
 * person instead of doing it twice.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { BanHit } from "./ban-signals.js";
import type { CodeStore } from "./code.js";

/** One try of a durable call: its key, and whether its submit step started. */
export interface CallTry {
  key: string;
  /**
   * The act that sends started (an irreversible click, a write's HTTP request): a failure
   * after it may have gone through. Before it, nothing left this machine.
   */
  submitted: boolean;
  /**
   * Runs once, synchronously, as the submit step starts and before the act: the send journal
   * writes `submitted` to disk here (`sites/send-journal.ts`). If it throws, the act never runs.
   */
  onSubmit?: () => void;
  /**
   * The leg found what it was asked for already there (the name already set, the org already
   * made): an answer with no submit step still counts as done (`markAlready`).
   */
  already?: boolean;
}

const calls = new AsyncLocalStorage<CallTry>();

/**
 * Run `fn` as part of the durable call `key` (invocation id + step name). Pass `t` to read
 * afterwards whether its submit step started.
 */
export const withCall = <T>(
  key: string,
  fn: () => Promise<T>,
  t: CallTry = { key, submitted: false },
): Promise<T> => calls.run(t, fn);

/** The durable call this code runs under, or null (a local run: nothing retries it). */
export const currentCall = (): string | null => calls.getStore()?.key ?? null;

/**
 * What one metered call did at the site (`sites/facade.ts` settles its cap from it): `reached`,
 * the site answered a request; `already`, the thing was there and nothing was done; `limited`,
 * the site undid the act (a follow gone after a reload), so more tries right now only add flags.
 */
export interface Reach {
  reached: boolean;
  already?: boolean;
  limited?: boolean;
  /** The page showed the account limited (`ban-signals`): the facade holds the whole account. */
  banned?: BanHit;
}

const reaches = new AsyncLocalStorage<Reach>();

export const withReach = <T>(r: Reach, fn: () => Promise<T>): Promise<T> => reaches.run(r, fn);

/** The metered call this code runs under, or null. */
export const currentReach = (): Reach | null => reaches.getStore() ?? null;

/** A request went to the site. */
export const markReached = (): void => {
  const r = reaches.getStore();
  if (r) r.reached = true;
};

/** The step that sends starts now: from here a failure may have gone through. */
export const markSubmitted = (): void => {
  markReached();
  const t = calls.getStore();
  if (!t || t.submitted) return;
  t.onSubmit?.();
  t.submitted = true;
};

/** Which leg a site call ran, and the route's path as written (`{param}`), for the call ledger. */
export interface LegTaken {
  /** `cache`: a kept answer (call-cache.ts), the site not called. */
  via?: "api" | "browser" | "cache";
  template?: string;
}

const legs = new AsyncLocalStorage<LegTaken>();

export const withLeg = <T>(l: LegTaken, fn: () => Promise<T>): Promise<T> => legs.run(l, fn);

/** The facade says which leg it starts. */
export const markLeg = (via: "api" | "browser" | "cache", template: string): void => {
  const l = legs.getStore();
  if (!l) return;
  l.via = via;
  l.template = template;
};

/**
 * The leg answers with no act because the thing is already there: a keyed irreversible call
 * then settles as sent. Without it, such a call's answer with no submit step is `not_sent`.
 */
export const markAlready = (): void => {
  const t = calls.getStore();
  if (t) t.already = true;
  const r = reaches.getStore();
  if (r) r.already = true;
};

/** The site undid the act: the facade holds the call's buckets for a while (`HOLD_STEPS_MS`). */
export const markLimited = (): void => {
  const r = reaches.getStore();
  if (r) r.limited = true;
};

/** The page showed the account limited: the facade holds every bucket of the account. */
export const markBanned = (hit: BanHit): void => {
  const r = reaches.getStore();
  if (r) r.banned = hit;
};

/** `out`, answered as already there (`markAlready`). */
export const already = <T>(out: T): T => {
  markAlready();
  return out;
};

export interface DoneActs {
  /** Whether this call already did this irreversible act on an earlier try. */
  has(call: string, act: string): boolean;
  add(call: string, act: string): void;
  /** Whether an earlier try started this act: with no `has`, nobody knows if it went through. */
  begun(call: string, act: string): boolean;
  /** The act starts now. Synchronous: it is on disk before this returns. */
  begin(call: string, act: string): void;
}

interface ActsFile {
  at: number;
  acts: string[];
  /** Absent in a file from before 2026-12-31. */
  begun?: string[];
  /** The file could not be read once: which acts it held is lost, so any may be done. */
  torn?: boolean;
}

/** A record outlives this long; Restate gives up on a step well before. */
export const KEEP_MS = 7 * 24 * 3_600_000;

/** One call's file in `dir`: the key hashed, so no invocation id lands in a file name. */
export const callFile = (dir: string, call: string): string =>
  join(dir, `${createHash("sha256").update(call).digest("hex").slice(0, 32)}.json`);

/** Drop the files in `dir` older than `KEEP_MS`. */
export function ageOut(dir: string, now: () => number = Date.now): void {
  for (const f of readdirSync(dir))
    try {
      if (now() - statSync(join(dir, f)).mtimeMs > KEEP_MS) rmSync(join(dir, f), { force: true });
    } catch {
      // gone already
    }
}

/**
 * Write `file` whole and owner-only, on the disk before this returns: the act that follows it must
 * not outlive its mark in a power cut. The bytes first, then the name (`put`), then the folder.
 */
export function writeToDisk(
  file: string,
  text: string,
  put: (tmp: string, file: string) => void = renameSync,
): void {
  // two processes may write one file: each has its own temp name
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600, flush: true });
  put(tmp, file);
  const folder = openSync(dirname(file), "r");
  try {
    fsyncSync(folder);
  } finally {
    closeSync(folder);
  }
}

/** Write a call's file whole (`writeToDisk`), after an age-out. */
export function writeCallFile(dir: string, call: string, body: unknown, now = Date.now): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  ageOut(dir, now);
  writeToDisk(callFile(dir, call), JSON.stringify(body));
}

/**
 * One small file per call that did an irreversible act; most calls never
 * write one. Invocation ids never repeat, so a record is never cleared on
 * success, only aged out. A file that cannot be read says of every act that
 * it began, so a retry stops for a person (as the send journal does).
 */
export function fileDoneActs(dir: string, now: () => number = Date.now): DoneActs {
  const read = (call: string): ActsFile | null => {
    try {
      const got = JSON.parse(readFileSync(callFile(dir, call), "utf8")) as ActsFile;
      return now() - got.at < KEEP_MS ? got : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      return { at: now(), acts: [], torn: true };
    }
  };
  return {
    has: (call, act) => read(call)?.acts.includes(act) ?? false,
    add(call, act) {
      const was = read(call);
      writeCallFile(dir, call, { ...was, at: now(), acts: [...(was?.acts ?? []), act] }, now);
    },
    begun(call, act) {
      const was = read(call);
      return was?.torn || (was?.begun?.includes(act) ?? false);
    },
    begin(call, act) {
      const was = read(call);
      const begun = [...(was?.begun ?? []), act];
      writeCallFile(dir, call, { ...was, at: now(), acts: was?.acts ?? [], begun }, now);
    },
  };
}

/**
 * `code`'s saved calls and act marks per durable call (`browser/code.ts`): a durable retry of the
 * step skips the reads and acts the last try finished. One jsonl per call and scope, appended
 * at each set, so `started` is on disk before the act; aged out like `fileDoneActs`.
 */
export function fileCodeStores(
  dir: string,
  now: () => number = Date.now,
): (call: string, scope: string) => CodeStore {
  return (call, scope) => {
    const file = callFile(dir, `${call} ${scope}`).replace(/\.json$/, ".jsonl");
    const saved = new Map<string, { value: unknown }>();
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      // none yet
    }
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const row = JSON.parse(line) as { key: string; value: unknown };
        saved.set(row.key, { value: row.value });
      } catch {
        // cut mid line by a crash: only that line is lost
      }
    }
    // a torn last line: the next mark starts its own line, never glued onto it
    let lead = text && !text.endsWith("\n") ? "\n" : "";
    let ready = false;
    return {
      get: (key) => saved.get(key),
      set(key, value) {
        if (!ready) {
          mkdirSync(dir, { recursive: true, mode: 0o700 });
          ageOut(dir, now);
          ready = true;
        }
        saved.set(key, { value });
        appendFileSync(file, `${lead}${JSON.stringify({ key, value })}\n`, { mode: 0o600 });
        lead = "";
      },
    };
  };
}
