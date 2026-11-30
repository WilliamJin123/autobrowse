/**
 * A yes/no over a channel the person owns: the question goes out as a
 * note, the answer is the first reply after it that parses as yes or no.
 * No reply by the deadline is no answer (null), which the gate never reads as a yes.
 */
import type { MessageReader } from "../auth/codes.js";
import { parseCommand } from "../channels/commands.js";
import type { Approval, Approver } from "./payment.js";
import { amountLine } from "./spend.js";

export interface AskOptions {
  note(text: string): Promise<void>;
  reader: MessageReader;
  /** The inbox replies land in (the phone's number, the Linq thread, the email). */
  inbox: string;
  timeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Told what was decided, for the log. */
  onAnswer?: (ask: Approval, answer: "yes" | "no" | "none") => void;
}

export const askLine = (ask: Approval): string =>
  `autobrowse on ${ask.site} wants to ${ask.what}${ask.amount ? ` (${amountLine(ask.amount)})` : ""} at ${ask.url}. Reply yes or no.`;

/** The panel's question: its buttons answer, so no "reply" line. */
export const paneLine = (ask: Approval): string =>
  `${ask.what}${ask.amount ? ` (${amountLine(ask.amount)})` : ""}\n${ask.url}`;

export function askOverChannel(opts: AskOptions): Approver {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const timeoutMs = opts.timeoutMs ?? 30 * 60_000; // a person is not at their phone every minute
  const pollMs = opts.pollMs ?? 3_000;
  /** The first yes or no after `since`; null at the deadline; undefined once `stop` aborts. */
  const poll = async (since: Date, stop: AbortSignal): Promise<boolean | null | undefined> => {
    const deadline = now() + timeoutMs;
    for (;;) {
      const replies = (await opts.reader.recent(opts.inbox, since))
        .filter((m) => m.at.getTime() >= since.getTime())
        .sort((a, b) => a.at.getTime() - b.at.getTime());
      // the pane answered meanwhile: a reply now is for no ask
      if (stop.aborted) return undefined;
      for (const m of replies) {
        const cmd = parseCommand(m.text);
        if (cmd?.kind === "approve" || cmd?.kind === "reject") return cmd.kind === "approve";
      }
      if (now() >= deadline) return null;
      await sleep(pollMs);
      if (stop.aborted) return undefined;
    }
  };
  return async (ask, via) => {
    const stop = new AbortController();
    const since = new Date(now());
    const sent = opts.note(askLine(ask));
    if (!via?.pane) await sent; // no pane: a failed note fails the ask, as before
    // the note can take seconds; the panel shows at once and may answer first
    const pane = via?.pane
      ? via.pane(paneLine(ask), stop.signal).catch(() => null)
      : Promise.resolve(null);
    const phone = sent.then(
      () => poll(since, stop.signal),
      () => pane, // a failed note leaves the pane to answer
    );
    try {
      // a pane that shows nothing (null) leaves the phone to answer alone
      const yes = await Promise.race([phone, pane.then((a) => (a === null ? phone : a))]);
      const answer = yes === true ? "yes" : yes === false ? "no" : "none";
      opts.onAnswer?.(ask, answer);
      return yes ?? null;
    } finally {
      stop.abort();
    }
  };
}

/**
 * The person is the session's panel alone (no phone, Linq or email): null when the
 * caller has no pane, and the gate then reads no answer.
 */
export const paneApprover: Approver = async (ask, via) => {
  if (!via?.pane) return null;
  return via.pane(paneLine(ask), new AbortController().signal);
};
