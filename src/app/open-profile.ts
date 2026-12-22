/**
 * `autobrowse open <profile>` (designs/2026-12-04-open-accounts.md): a stored account's own
 * profile in a Chrome window, for a person. No copy of the sign-in: the same folder the runs use.
 * The open window holds the profile; worker calls wait on it (`browser/profile-wait`).
 */
import { resolveLogin, type SiteLogin } from "../auth/login.js";
import type { Proc } from "../browser/reap.js";

/** A browser we drive: Playwright launches with one of these; a person's window has none. */
const DRIVEN = /--remote-debugging-(?:pipe|port)|--enable-automation/;

export interface OpenDeps {
  profileDir: string;
  /** The profile's exit (`EGRESS_SITES`), or null for the machine's own line. */
  exit: string | null;
  /** The pid that holds the folder, and its command, or null. */
  holder: { pid: number; command: string } | null;
  logins: readonly SiteLogin[];
}

export type OpenPlan =
  | { open: true; urls: string[]; again: boolean }
  | { open: false; why: string };

/** What `open` does for `profile`: the URLs, or why not. */
export function openPlan(profile: string, url: string | undefined, d: OpenDeps): OpenPlan {
  if (d.exit)
    return {
      open: false,
      why: `${profile} goes out through the ${d.exit} exit; a plain window would use this Mac's own line. Open it in a session: start.sh ${profile} --window`,
    };
  if (d.holder && DRIVEN.test(d.holder.command))
    return {
      open: false,
      why: `${profile} is open in an autobrowse browser (pid ${d.holder.pid}): \`autobrowse browsers\` shows which; a live session moves to Chrome with ⌘⇧O in the hub`,
    };
  const home = resolveLogin(d.logins, profile.split("@")[0] ?? profile)?.home;
  const urls = url ? [url] : home ? [home] : [];
  // a window of ours holds it: Chrome passes the URL to that window
  return { open: true, urls, again: d.holder !== null };
}

/** The pid holding `profileDir` and its command line. */
export function holderOfDir(
  procs: Proc[],
  profileDir: string,
  holderPid: (procs: Proc[], dir: string) => number | null,
): { pid: number; command: string } | null {
  const pid = holderPid(procs, profileDir);
  if (!pid) return null;
  return { pid, command: procs.find((p) => p.pid === pid)?.command ?? "" };
}
