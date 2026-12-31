/**
 * `{via: "outlook-web", profile}`: the mailbox read in the browser profile signed in as the address
 * (the `outlookInbox` flow, WA-1583): every mail lands there, whatever a forward drops. About 15 s
 * cold, so the race reads it every 10 s; the browser stays between polls.
 */
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { Message } from "../../auth/codes.js";
import type { BrowserState } from "../../authbridge/snapshot.js";
import type { SourceKind } from "../source.js";

const options = z.object({ profile: z.string().trim().min(1) });

export const outlookWeb: SourceKind<z.infer<typeof options>> = {
  via: "outlook-web",
  arg: "profile",
  options,
  make: (o, ctx) => ({
    id: `outlook-web(${o.profile})`,
    everyMs: 10_000,
    // async: a missing browser rejects, never throws past `allSettled`
    read: async ({ since }) => {
      if (!ctx.outlook) throw new Error(`no browser here to read ${o.profile}'s mailbox`);
      return ctx.outlook(o.profile, since);
    },
  }),
};

/** The list a read last saw, shared by every process: one the profile turns away reads it. */
export const WEB_LIST_FRESH_MS = 20_000;
/** Asks in this window share one read. */
const SHARE_MS = 2_000;
/**
 * A turned-away read waits this long for the list the other process is reading: a poller reads every
 * 10 s and a read takes about 15 s, so its next list lands inside it.
 */
const TURN_MS = 30_000;
const TURN_POLL_MS = 1_000;
/** One throwaway read at a time across processes; a claim older than this is a dead one's. */
const CLAIM_STALE_MS = 90_000;

interface WebList {
  at: number;
  messages: Array<Omit<Message, "at"> & { at: string }>;
}

const nameOf = (profile: string) => profile.replace(/[^\w@.-]/g, "_");

/** Writes `body` to `file` (mode 0600) through a rename: a reader never sees half of it. */
function keep(file: string, body: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, body, { mode: 0o600 });
  renameSync(tmp, file);
}

/** The profile's cookies and storage after an ok read: what a busy-profile read signs in with. */
export function keepState(dir: string, profile: string, state: BrowserState): void {
  keep(join(dir, `${nameOf(profile)}.state.json`), JSON.stringify(state));
}

export interface OutlookReaderOptions {
  /**
   * One `outlookInbox` run: its rows, newest first. With `state`: in a throwaway browser signed in
   * from it, which takes no lock on the profile.
   */
  run(profile: string, state?: BrowserState): Promise<Message[]>;
  /** Where each profile's last list and sign-in state are kept (`web-inbox/<profile>.json`, `.state.json`). */
  dir: string;
  /** The profile is open in another process. */
  busy(err: unknown): boolean | Promise<boolean>;
  now?: () => number;
  /** The wait between looks at the shared list. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Reads a profile's mailbox; asks in the same 2 s share one read. Each read writes the list to
 * `<dir>/<profile>.json`. A process the profile turns away reads that file while it is under 20 s
 * old; else it reads once in a throwaway browser signed in from the state an earlier read left
 * (`keepState`), one process at a time; else it waits up to 30 s for the next list another process
 * writes; else it throws (the race keeps the error and reads the other sources).
 */
export function outlookReader(
  o: OutlookReaderOptions,
): (profile: string, since: Date) => Promise<Message[]> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const fileOf = (profile: string, ext: string) => join(o.dir, `${nameOf(profile)}${ext}`);
  const fromFile = (profile: string): Message[] | null => {
    try {
      const got = JSON.parse(readFileSync(fileOf(profile, ".json"), "utf8")) as WebList;
      if (now() - got.at > WEB_LIST_FRESH_MS) return null;
      return got.messages.map((m) => ({ ...m, at: new Date(m.at) }));
    } catch {
      return null;
    }
  };
  const read = async (profile: string, state?: BrowserState): Promise<Message[]> => {
    const rows = (await o.run(profile, state)).map(({ from, subject, text, at }) => ({
      from,
      subject,
      text,
      at,
    }));
    keep(fileOf(profile, ".json"), JSON.stringify({ at: now(), messages: rows }));
    return rows;
  };
  /** The claim file: made whole or not at all, so two processes never both hold it. */
  const claim = (profile: string): (() => void) | null => {
    const file = fileOf(profile, ".claim");
    mkdirSync(o.dir, { recursive: true });
    for (let tries = 0; tries < 2; tries++) {
      try {
        closeSync(openSync(file, "wx", 0o600));
        return () => rmSync(file, { force: true });
      } catch {
        // held: by a live read, or by a dead one past the bound
        try {
          if (Date.now() - statSync(file).mtimeMs < CLAIM_STALE_MS) return null;
          rmSync(file, { force: true });
        } catch {
          // gone already
        }
      }
    }
    return null;
  };
  const throwaway = async (profile: string): Promise<Message[] | null> => {
    let state: BrowserState;
    try {
      state = JSON.parse(readFileSync(fileOf(profile, ".state.json"), "utf8")) as BrowserState;
    } catch {
      return null;
    }
    const release = claim(profile);
    if (!release) return null;
    try {
      return await read(profile, state);
    } catch {
      return null; // signed out, or no browser: the busy error stands
    } finally {
      release();
    }
  };
  /** In line: the next list the process that holds the profile (or the claim) writes. */
  const nextList = async (profile: string): Promise<Message[] | null> => {
    for (let waited = 0; waited < TURN_MS; waited += TURN_POLL_MS) {
      await sleep(TURN_POLL_MS);
      const seen = fromFile(profile);
      if (seen) return seen;
    }
    return null;
  };
  const web = async (profile: string): Promise<Message[]> => {
    try {
      return await read(profile);
    } catch (err) {
      const seen = (await o.busy(err))
        ? (fromFile(profile) ?? (await throwaway(profile)) ?? (await nextList(profile)))
        : null;
      if (seen) return seen;
      throw err;
    }
  };
  const last = new Map<string, { at: number; read: Promise<Message[]> }>();
  return async (profile, since) => {
    let got = last.get(profile);
    if (!got || now() - got.at > SHARE_MS) {
      const read = web(profile);
      read.catch(() => undefined);
      got = { at: now(), read };
      last.set(profile, got);
    }
    return (await got.read).filter((m) => m.at >= since);
  };
}
