/**
 * Outlook on the web: the inbox list as the page's own call returns it (WA-1583). For a
 * mailbox no token can read (a school tenant that refuses Mail.Read consent): its codes are
 * read here, in the profile signed in as it. Read only: the list call marks nothing read.
 *
 * Mapped 2026-12-04 in explore as microsoft@uw: the mailbox (outlook.cloud.microsoft/mail/)
 * loads its list with `POST /owa/service.svc?action=FindConversation`; `Body.Conversations[]`
 * holds the sender, topic, delivery time and a preview of ~250 chars (a code mail's code is in it).
 */
import type { Message } from "../../auth/codes.js";
import { defineFlow } from "../flow.js";
import { captureJson } from "../page-json.js";

export const OUTLOOK_MAIL = "https://outlook.cloud.microsoft/mail/";
const LIST_CALL = /\/owa\/service\.svc\?action=FindConversation\b/;
const LIST_MS = 25_000;
const QUIET_MS = 2_000;

export interface InboxMessage extends Message {
  /** The sender's address (`from` is "Name <address>"). */
  address: string;
  unread: boolean;
  /** The conversation as the page holds it, whole. */
  raw: Record<string, unknown>;
}

interface Conversation {
  ConversationTopic?: string;
  Preview?: string;
  LastDeliveryTime?: string;
  UnreadCount?: number;
  LastSender?: { Mailbox?: { Name?: string; EmailAddress?: string } };
  UniqueSenders?: string[];
}

/** The list call's rows, newest first; a body of another shape gives none. */
export function inboxRows(bodies: readonly unknown[]): InboxMessage[] {
  const seen = new Map<string, InboxMessage>();
  for (const b of bodies) {
    const list = (b as { Body?: { Conversations?: Conversation[] } })?.Body?.Conversations;
    for (const c of Array.isArray(list) ? list : []) {
      const at = new Date(c.LastDeliveryTime ?? "");
      if (Number.isNaN(at.getTime())) continue;
      const box = c.LastSender?.Mailbox;
      const address = box?.EmailAddress ?? "";
      const name = box?.Name ?? c.UniqueSenders?.[0] ?? "";
      const m: InboxMessage = {
        from: address ? `${name} <${address}>` : name,
        address,
        subject: c.ConversationTopic ?? "",
        text: c.Preview ?? "",
        at,
        unread: (c.UnreadCount ?? 0) > 0,
        raw: c as Record<string, unknown>,
      };
      // the same conversation in two list loads: one row
      seen.set(`${m.subject}\n${m.from}\n${at.toISOString()}`, m);
    }
  }
  return [...seen.values()].sort((a, b) => b.at.getTime() - a.at.getTime());
}

export interface OutlookInboxInput {
  /** Only mail delivered at or after this; absent: the whole first page. */
  since?: string;
}

export const outlookInbox = defineFlow<OutlookInboxInput, { messages: InboxMessage[] }>({
  site: "outlook",
  name: "inbox",
  strategies: ["intercept"],
  reads: true,
  offscreen: true,
  async run(fp, input) {
    const { bodies } = await captureJson(fp, { match: LIST_CALL }, async (seen) => {
      await fp.open(OUTLOOK_MAIL);
      // the pinned mail comes in a call of its own first; the list follows: take calls until quiet
      let quietSince = 0;
      for (let waited = 0, had = 0; waited < LIST_MS; waited += 250) {
        await fp.wait(250);
        if (seen.length !== had) [had, quietSince] = [seen.length, waited];
        if (had > 0 && waited - quietSince >= QUIET_MS) break;
      }
    });
    const rows = inboxRows(bodies);
    if (!rows.length && !bodies.length)
      return fp.human(`no inbox list at ${fp.url()} (FindConversation never answered)`);
    const since = input.since ? new Date(input.since).getTime() : -Infinity;
    return { messages: rows.filter((m) => m.at.getTime() >= since) };
  },
});
