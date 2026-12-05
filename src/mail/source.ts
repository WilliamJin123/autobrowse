/**
 * One way an address's mail is read (designs/2026-12-04-email-codes.md, v2). `accounts.json`
 * names a list per address (`mail: [{via, …}]`); the registry makes a `MailSource` of each.
 * A new kind is one file under `sources/` and one line in `registry.ts`.
 */
import type { z } from "zod";
import type { Message, MessageReader } from "../auth/codes.js";

export interface MailSource {
  /** Its name in a miss report and `accounts list`: `forward(bootleg@gmail.com)`. */
  id: string;
  /** How often the race reads it. */
  everyMs: number;
  /** Mail at or after `since`, newest first; throws when it cannot read this time. */
  read(q: { since: Date }): Promise<Message[]>;
}

/** What a source reads with, for one address. */
export interface SourceContext {
  /** The address the mail was sent to. */
  address: string;
  /** Gmail by the API: an address's own token, or the Workspace service account. */
  gmail: MessageReader;
  /** A signed-in mailbox's list (Outlook on the web), by browser profile; absent: no browser here. */
  outlook?: (profile: string, since: Date) => Promise<Message[]>;
}

/** One entry of an account's `mail` list, as stored. */
export type MailSpec = { via: string } & Record<string, unknown>;

export interface SourceKind<O extends object = object> {
  via: string;
  /** The option `accounts add --mail <via>:<value>` fills. */
  arg?: keyof O & string;
  options: z.ZodType<O>;
  make(o: O, ctx: SourceContext): MailSource;
}
