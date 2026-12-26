/** An explore session's files: the journal of acts that worked (a recording in the making) and the owner-only token file the CLI leaves for the session's life. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Action, parseSaved } from "../recorder/types.js";

/** An action minus what the journal fills in, per union member. */
export type Journaled = Action extends infer A
  ? A extends Action
    ? Omit<A, "t" | "url">
    : never
  : never;

/** Where a session's journal lives between lives: `id` is the port (CLI) or the agent session. */
export const journalFileFor = (recordingsDir: string, site: string, id: string): string =>
  join(recordingsDir, `.explore-${site}`, `journal-${id}.jsonl`);

/** A desktop session's journal (`autobrowse desktop start <name>`). */
export const desktopJournalFor = (recordingsDir: string, name: string, port: number): string =>
  join(recordingsDir, `.desktop-${name}`, `journal-port-${port}.jsonl`);

/** The journal a session on this port keeps: `desktop:<name>` or an explore site. */
export const sessionJournalFor = (recordingsDir: string, site: string, port: number): string =>
  site.startsWith("desktop:")
    ? desktopJournalFor(recordingsDir, site.slice("desktop:".length), port)
    : journalFileFor(recordingsDir, site, `port-${port}`);

/** The acts a dead session left, oldest first; lines that do not parse are skipped. */
export function readJournal(file: string): Action[] {
  if (!existsSync(file)) return [];
  const out: Action[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(parseSaved(line) as Action);
    } catch {
      // a line cut by the crash
    }
  }
  return out;
}

/** The number after the highest one `re` finds in `dir`'s file names; 1 with none. */
export const nextShot = (dir: string, re: RegExp): number =>
  Math.max(0, ...readdirSync(dir).map((f) => Number(re.exec(f)?.[1] ?? 0))) + 1;

/** The token file the CLI uses for a port: `$TMPDIR/autobrowse/explore-<port>.token`. */
export const tokenFileFor = (port: number): string =>
  join(tmpdir(), "autobrowse", `explore-${port}.token`);
