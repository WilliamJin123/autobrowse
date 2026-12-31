/**
 * One-time acts in an explore session (designs/2026-12-10-task-resume.md R3), kept in the send
 * journal (`sites/send-journal`): start, submitted on disk before the act, the verdict after. A
 * later session finds the record and never repeats the act unchecked.
 */
import type { SendJournal } from "../sites/send-journal.js";
import type { Command } from "./commands.js";
import type { SendRead } from "./sends.js";

/** A click that may send, apply or pay: refused without `"once": true` where the journal is on. */
export const ONCE_CLICK =
  /\b(submit|send|pay|pay now|purchase|buy|checkout|check out|place order|complete (order|purchase))\b/i;

export interface OnceRefusal {
  status: number;
  body: { error: string; once?: { id: string; verdict: string; startedAt: string } };
}

/** Before a marked act: a refusal, or null once the record says submitted (on disk). */
export function onceStart(
  j: SendJournal,
  id: string | null,
  c: Command,
  o: { site: string; resend: boolean },
): OnceRefusal | null {
  if (!id) return { status: 400, body: { error: 'once: give the act an id ("id":"submit-1")' } };
  if (c.cmd === "batch")
    return { status: 400, body: { error: "once: one act per command, never in a batch" } };
  const rec = j.get(id);
  const v = rec?.verdict?.verdict;
  if (rec?.submitted && v !== "not_sent" && !o.resend) {
    const once = { id, verdict: v ?? "unknown", startedAt: rec.startedAt };
    return {
      status: 409,
      body: {
        error:
          v === "sent"
            ? `${id} went out at ${rec.startedAt}: never again. Go on from the page after it`
            : `${id} started at ${rec.startedAt} and may have gone out. Check first: the page, the site's own list, a confirmation mail. Not sent: the same command with "resend": true`,
        once,
      },
    };
  }
  const mine = j.start(
    {
      key: id,
      site: o.site,
      method: "explore",
      path: c.cmd,
      account: null,
      input: { cmd: c.cmd, ...("hints" in c && c.hints ? { hints: c.hints } : {}) },
    },
    rec !== null,
  );
  if (!mine) return { status: 409, body: { error: `${id} started in another session just now` } };
  j.submitted(id);
  return null;
}

/** After the act: what it did. A miss never touched the page; an error past the miss may have. */
export function onceEnd(
  j: SendJournal,
  id: string,
  end:
    | { ok: true; url: string; invalid: number; read?: SendRead }
    | { ok: false; missed: boolean; error: string },
  now: () => number = Date.now,
): void {
  if (end.ok)
    j.settle(
      id,
      end.invalid
        ? {
            verdict: "not_sent",
            reason: `${end.invalid} field(s) refused`,
            how: "refused",
          }
        : end.read?.verdict === "not_sent"
          ? { verdict: "not_sent", reason: end.read.reason, how: "refused" }
          : {
              verdict: "sent",
              id: null,
              url: end.url,
              at: new Date(now()).toISOString(),
              how: "answer",
            },
    );
  else if (end.missed)
    j.settle(id, { verdict: "not_sent", reason: end.error.slice(0, 200), how: "before_submit" });
  // any other error: no verdict, so the next session checks before it acts
}
