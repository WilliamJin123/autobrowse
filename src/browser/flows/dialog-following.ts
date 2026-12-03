/**
 * A Following list shown in a dialog (TikTok, Threads): read its `/@<handle>` rows, scroll its
 * list box, until it holds the profile's own count, `max`, or a few scrolls bring nothing new.
 */
import type { FlowPage } from "../flow.js";
import { pageCall } from "../page-world.js";
import { scrollCollect } from "../scroll-collect.js";

export interface Followed {
  username: string;
  name: string | null;
}

/** "82", "1.2K", "3M" (a "followers" word after is fine) as a number; null when unreadable. */
export function countOf(s: string): number | null {
  const m = /^([\d.,]+)\s*([KMB])?\b/i.exec(s.trim());
  if (!m?.[1]) return null;
  const n = Number(m[1].replace(/,/g, ""));
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? "").toUpperCase()] ?? 1;
  return Number.isFinite(n) ? Math.round(n * mult) : null;
}

export interface DialogFollowing {
  /** Which dialog: the first `sel` match whose text matches `text` (absent: none open). */
  dialog: { sel: string; text?: string };
  /** CSS for the list box that scrolls, inside the dialog; omitted: the first box that scrolls. */
  box?: string;
  /** One row from its link's href and its row's text (the largest box around that one handle). */
  row: (href: string, text: string) => Followed | null;
  max?: number | undefined;
  /** The profile's own count: collection ends when it holds this many. */
  listed: number | null;
}

export async function dialogFollowing(fp: FlowPage, o: DialogFollowing): Promise<Followed[]> {
  const cap = Math.min(Math.max(1, o.max ?? 1000), 1000);
  const { rows } = await scrollCollect(fp, {
    read: async () =>
      (await pageCall(fp.page, "dialog.rows", o.dialog).catch(() => []))
        .map(([href, text]) => o.row(href, text))
        .filter((f): f is Followed => f !== null),
    key: (f) => f.username.toLowerCase(),
    max: Math.min(cap, o.listed ?? cap),
    scroll: async () => {
      await pageCall(fp.page, "dialog.scroll", {
        dialog: o.dialog,
        ...(o.box ? { box: o.box } : {}),
      }).catch(() => undefined);
    },
    settleMs: 1_500,
  });
  return rows;
}
