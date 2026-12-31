/**
 * The send journal (designs/2026-10-16-send-verdicts.md): per send key, what this machine knows
 * of one keyed write. It outlives the process. Restate gives a call back its failure; this file
 * says whether the write went out. One small JSON file per key, written whole and synced
 * (`writeToDisk`), so a crash or a power cut leaves the old record or the new one, never half of one.
 *
 * The order that matters: `start` before the leg runs, `submitted` on disk before the act
 * (`markSubmitted`'s hook), the verdict last. A key that is started and never submitted, with no
 * call running it, did not send. A key that is submitted with no verdict may have.
 *
 * Two processes may hold one key: one of them starts it, and `submitted` and `lapse` go for one
 * claim, so a key given up as not sent is never clicked after.
 */
import { createHash } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { writeToDisk } from "../browser/attempt.js";
import { isFinal, type SendVerdict } from "./verdict.js";

/** A record outlives this long, aged out like `fileDoneActs`. */
export const KEEP_MS = 30 * 24 * 3_600_000;

/** What is kept per send key. */
export interface SendRecord {
  key: string;
  site: string;
  method: string;
  path: string;
  /** The account the caller named; null when the policy picked one. */
  account: string | null;
  /** The request as sent: the verify read needs its words. */
  input: Record<string, unknown>;
  /** ISO. The verify read matches rows made since then. */
  startedAt: string;
  /** The submit step started (an irreversible click, the write's HTTP request). */
  submitted: boolean;
  /** Absent until the call or a verify read settles it. */
  verdict?: SendVerdict;
  /** Verify reads made so far. */
  tries: number;
  /** ISO. The last verify read began; a site's `VERIFY_GAP_MS` counts from it. */
  readAt?: string;
}

/** What a new record is made from. */
export type SendStart = Pick<SendRecord, "key" | "site" | "method" | "path" | "account" | "input">;

export interface SendJournal {
  get(key: string): SendRecord | null;
  /**
   * Begin a record; `submitted` false, no verdict. Null when the key has one: another process
   * started it. `again` replaces it (a person sends an act once more).
   */
  start(s: SendStart, again?: boolean): SendRecord | null;
  /**
   * The submit step starts now. Synchronous: it is on disk before this returns. Throws when the key
   * is settled (another process gave it up), so the act never runs.
   */
  submitted(key: string): void;
  /** Settle a key that never submitted; null when its submit step started first. */
  lapse(key: string, verdict: SendVerdict): SendVerdict | null;
  /**
   * Keep a verdict. A final one stands: a later one never replaces it. An `unknown` is replaced
   * by any later verdict. Answers the verdict that stands (the one passed when the key has no
   * record any more).
   */
  settle(key: string, verdict: SendVerdict): SendVerdict;
  /** One more verify read made. */
  tried(key: string, at?: Date): void;
  /** Drop a record that never submitted nor settled (a busy profile, a bad request): nothing was asked of the site. */
  forget(key: string): void;
  /** A call in this process is running this key's leg. Not kept on disk: a restart clears it. */
  live(key: string): boolean;
  enter(key: string): void;
  leave(key: string): void;
}

/** Where records live: a directory, or a map for tests. */
interface Store {
  read(key: string): SendRecord | null;
  write(rec: SendRecord): void;
  /** Write a record its key has none of; false when it has one. */
  create(rec: SendRecord): boolean;
  /** Take the key's one claim, to submit or to give up; false when it is taken. */
  claim(key: string): boolean;
  /** Drop the record and its claim. */
  remove(key: string): void;
  /** Drop what is older than `KEEP_MS`. */
  sweep(): void;
}

function journalOver(store: Store, now: () => number): SendJournal {
  const running = new Set<string>();
  const alive = (rec: SendRecord | null): SendRecord | null =>
    rec && now() - new Date(rec.startedAt).getTime() < KEEP_MS ? rec : null;
  const update = (key: string, change: (r: SendRecord) => SendRecord): void => {
    const rec = alive(store.read(key));
    if (rec) store.write(change(rec));
  };
  const settle = (key: string, verdict: SendVerdict): SendVerdict => {
    let standing = verdict;
    update(key, (r) => {
      if (r.verdict && isFinal(r.verdict)) {
        standing = r.verdict;
        return r;
      }
      return { ...r, verdict };
    });
    return standing;
  };
  return {
    get: (key) => alive(store.read(key)),
    start(s, again = false) {
      store.sweep();
      const rec: SendRecord = {
        ...s,
        startedAt: new Date(now()).toISOString(),
        submitted: false,
        tries: 0,
      };
      // An aged record whose file was touched later than its start: the sweep left it.
      // One that is not there is never removed: another process may be creating it.
      const old = store.read(s.key);
      if (again || (old && !alive(old))) store.remove(s.key);
      return store.create(rec) ? rec : null;
    },
    submitted(key) {
      const v = store.read(key)?.verdict;
      if ((v && isFinal(v)) || !store.claim(key))
        throw new Error("another process settled this send first: it does not go out");
      update(key, (r) => ({ ...r, submitted: true }));
    },
    lapse: (key, verdict) => (store.claim(key) ? settle(key, verdict) : null),
    settle,
    tried(key, at = new Date()) {
      update(key, (r) => ({ ...r, tries: r.tries + 1, readAt: at.toISOString() }));
    },
    forget(key) {
      const rec = store.read(key);
      if (rec && !rec.submitted && !rec.verdict) store.remove(key);
    },
    live: (key) => running.has(key),
    enter: (key) => void running.add(key),
    leave: (key) => void running.delete(key),
  };
}

/** Records in memory: tests, and a process that wants no disk. */
export function memorySendJournal(now: () => number = Date.now): SendJournal {
  const map = new Map<string, SendRecord>();
  const claims = new Set<string>();
  const write = (rec: SendRecord) => void map.set(rec.key, structuredClone(rec));
  return journalOver(
    {
      read: (key) => {
        const r = map.get(key);
        return r ? structuredClone(r) : null;
      },
      write,
      create(rec) {
        if (map.has(rec.key)) return false;
        write(rec);
        return true;
      },
      claim: (key) => !claims.has(key) && Boolean(claims.add(key)),
      remove(key) {
        map.delete(key);
        claims.delete(key);
      },
      sweep: () => {},
    },
    now,
  );
}

/**
 * One file per key under `dir`, named by the key's sha256, mode 0600, and an empty `.claim` beside
 * it once the key submits or lapses. A file that will not parse
 * reads as a send that may have gone out with no verdict, so a rerun verifies and never writes.
 */
export function fileSendJournal(dir: string, now: () => number = Date.now): SendJournal {
  const base = (key: string) => join(dir, createHash("sha256").update(key).digest("hex"));
  const file = (key: string) => `${base(key)}.json`;
  /** Run a call that fails when the file is there; false then. */
  const isNew = (make: () => void): boolean => {
    try {
      make();
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw err;
    }
  };
  return journalOver(
    {
      read(key) {
        let text: string;
        try {
          text = readFileSync(file(key), "utf8");
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw err;
        }
        try {
          return JSON.parse(text) as SendRecord;
        } catch {
          const since = new Date(now()).toISOString();
          return {
            key,
            site: "",
            method: "",
            path: "",
            account: null,
            input: {},
            startedAt: since,
            submitted: true,
            verdict: {
              verdict: "unknown",
              reason: "the journal record is unreadable",
              since,
              next: null,
            },
            tries: 0,
          };
        }
      },
      write(rec) {
        mkdirSync(dir, { recursive: true });
        writeToDisk(file(rec.key), JSON.stringify(rec));
      },
      // A link, not a `wx` write: the name appears with the whole record in it, or not at all.
      create: (rec) =>
        isNew(() =>
          writeToDisk(file(rec.key), JSON.stringify(rec), (tmp, to) => {
            try {
              linkSync(tmp, to);
            } finally {
              rmSync(tmp, { force: true });
            }
          }),
        ),
      claim: (key) =>
        isNew(() => writeFileSync(`${base(key)}.claim`, "", { mode: 0o600, flag: "wx" })),
      remove(key) {
        rmSync(file(key), { force: true });
        rmSync(`${base(key)}.claim`, { force: true });
      },
      sweep() {
        mkdirSync(dir, { recursive: true });
        for (const f of readdirSync(dir))
          try {
            if (now() - statSync(join(dir, f)).mtimeMs > KEEP_MS)
              rmSync(join(dir, f), { force: true });
          } catch {
            // gone already
          }
      },
    },
    now,
  );
}
