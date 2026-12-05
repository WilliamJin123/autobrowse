/**
 * `{via: "outlook-web", profile}`: the mailbox read in the browser profile signed in as the address
 * (the `outlookInbox` flow, WA-1583): every mail lands there, whatever a forward drops. About 15 s
 * cold, so the race reads it every 10 s; the browser stays between polls.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Message } from "../../auth/codes.js";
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

interface WebList {
  at: number;
  messages: Array<Omit<Message, "at"> & { at: string }>;
}

export interface OutlookReaderOptions {
  /** One `outlookInbox` run in the profile: its rows, newest first. */
  run(profile: string): Promise<Message[]>;
  /** Where each profile's last list is kept (`web-inbox/<profile>.json`). */
  dir: string;
  /** The profile is open in another process. */
  busy(err: unknown): boolean | Promise<boolean>;
  now?: () => number;
}

/**
 * Reads a profile's mailbox; asks in the same 2 s share one read. Each read writes the list to
 * `<dir>/<profile>.json`; a process the profile turns away reads that file while it is under 20 s
 * old, else throws (the race keeps the error and reads the other sources).
 */
export function outlookReader(
  o: OutlookReaderOptions,
): (profile: string, since: Date) => Promise<Message[]> {
  const now = o.now ?? Date.now;
  const fileOf = (profile: string) => join(o.dir, `${profile.replace(/[^\w@.-]/g, "_")}.json`);
  const fromFile = (profile: string): Message[] | null => {
    try {
      const got = JSON.parse(readFileSync(fileOf(profile), "utf8")) as WebList;
      if (now() - got.at > WEB_LIST_FRESH_MS) return null;
      return got.messages.map((m) => ({ ...m, at: new Date(m.at) }));
    } catch {
      return null;
    }
  };
  const web = async (profile: string): Promise<Message[]> => {
    try {
      const rows = (await o.run(profile)).map(({ from, subject, text, at }) => ({
        from,
        subject,
        text,
        at,
      }));
      mkdirSync(o.dir, { recursive: true });
      const tmp = `${fileOf(profile)}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ at: now(), messages: rows }), { mode: 0o600 });
      renameSync(tmp, fileOf(profile));
      return rows;
    } catch (err) {
      const seen = (await o.busy(err)) ? fromFile(profile) : null;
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
