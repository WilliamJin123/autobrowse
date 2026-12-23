/**
 * A site's quirks the code cannot fix, for the agent on that host: the first answer there carries
 * them (`siteNotes`), and `{"cmd":"siteNotes"}` reads them. A quirk the code can fix is fixed
 * instead. designs/2026-12-15-command-help.md.
 */
import { registrable } from "../auth/guard.js";

export interface SiteNotes {
  site: string;
  /** Registrable domains whose pages get these notes. */
  hosts: readonly string[];
  /** Short lines, one rule each. */
  lines: readonly string[];
}

export const SITE_NOTES: readonly SiteNotes[] = [
  {
    site: "google",
    hosts: ["google.com", "gmail.com"],
    lines: [
      "Google signs in only in a profile that owns the account (`gmail`, `youtube@<label>`); elsewhere `google-login` stops at the wall.",
      'For a code Google mails, use `place{secret:"code"}`; never open Gmail for it.',
    ],
  },
  {
    site: "youtube",
    hosts: ["youtube.com"],
    lines: [
      "YouTube signs in through `google-login`. Bare `youtube` owns no account: name one in `plan.account`.",
      "More than a quick task as another account: start a session as it (`start.sh youtube@<label>`).",
    ],
  },
  {
    site: "linkedin",
    hosts: ["linkedin.com"],
    lines: [
      "Explore LinkedIn only as `linkedin@wren`, never William's own: reads, under 20 page loads, stop on a 429.",
    ],
  },
  {
    site: "microsoft",
    hosts: ["microsoft.com", "live.com", "office.com", "microsoftonline.com"],
    lines: [
      "No account opens Excel for the web yet (tried 2026-12-22). `microsoft`: click `Send code`, then `place code`; `microsoft-login` does not know that page. Then it demands new recovery details with no skip: adding them is William's call.",
      "`microsoft@excel` and `microsoft@sheets` hold passwords of sign-ups that never finished: no such accounts exist. Microsoft refuses an address with a plus sign, and the outlook.com sign-up ends in a press-and-hold robot check.",
    ],
  },
];

/** The notes for a page's host, or a site by name; [] when none. */
export function siteNotesFor(o: { host?: string; site?: string }): SiteNotes[] {
  if (o.site) return SITE_NOTES.filter((n) => n.site === o.site);
  const reg = o.host ? registrable(o.host.toLowerCase()) : "";
  return reg ? SITE_NOTES.filter((n) => n.hosts.includes(reg)) : [];
}

/** The answer's shape: `{site: lines}`. */
export const notesBySite = (notes: readonly SiteNotes[]): Record<string, readonly string[]> =>
  Object.fromEntries(notes.map((n) => [n.site, n.lines]));
