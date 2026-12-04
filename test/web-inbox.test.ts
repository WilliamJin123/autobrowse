/** WA-1583: an address read in its signed-in mailbox (Outlook on the web), before any forward. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { webInboxes } from "../src/app/services-signin.js";
import type { Message } from "../src/auth/codes.js";
import { messageSource } from "../src/auth/codes.js";
import { inboxRoute, webLogin, webRead } from "../src/auth/inbox-route.js";
import { inboxRows } from "../src/browser/flows/outlook-inbox.js";

// the list call's shape, cut from a live FindConversation answer (12-04)
const conv = (topic: string, at: string, name: string, address: string, preview: string) => ({
  ConversationTopic: topic,
  LastDeliveryTime: at,
  UnreadCount: 1,
  Preview: preview,
  LastSender: { Mailbox: { Name: name, EmailAddress: address, RoutingType: "SMTP" } },
});
const GH = conv(
  "Security code for your application to Hudson River Trading",
  "2026-12-04T16:30:05-05:00",
  "Greenhouse",
  "no-reply@us.greenhouse-mail.io",
  "Copy and paste this code into the security code field on your application: Xb7kQ2mZ",
);
const DELL = conv(
  "Confirm your identity",
  "2026-12-04T17:38:53-05:00",
  "Dell Recruiting Team",
  "dellrecruiting@recruiting.dell.com",
  "You must confirm your identity using the one-time pass code : 235177",
);

describe("inboxRows", () => {
  it("reads sender, subject, preview and time; one row per conversation across list loads", () => {
    const rows = inboxRows([
      { Body: { Conversations: [DELL] } },
      { Body: { Conversations: [DELL, GH] } },
      { Body: { Folders: [] } },
    ]);
    expect(rows.map((r) => [r.subject, r.from, r.at.toISOString()])).toEqual([
      [
        "Confirm your identity",
        "Dell Recruiting Team <dellrecruiting@recruiting.dell.com>",
        "2026-12-04T22:38:53.000Z",
      ],
      [
        GH.ConversationTopic,
        "Greenhouse <no-reply@us.greenhouse-mail.io>",
        "2026-12-04T21:30:05.000Z",
      ],
    ]);
    expect(rows[0]?.unread).toBe(true);
  });
});

describe("the web route", () => {
  const o = {
    env: () => undefined,
    workspaceDomain: null,
    forwards: new Map([["w3@uni.example", "dump@gmail.com"]]),
    web: new Map([["w3@uni.example", "outlook@uw"]]),
  };

  it("comes before the forward: every mail lands in the mailbox, a forward drops some", () => {
    expect(inboxRoute("W3@Uni.example", o)).toEqual({
      read: "web:outlook@uw",
      to: null,
      // the forward answers a poll the mailbox cannot
      or: { read: "dump@gmail.com", to: "w3@uni.example" },
    });
    expect(inboxRoute("w3@uni.example", { ...o, web: new Map() })).toEqual({
      read: "dump@gmail.com",
      to: "w3@uni.example",
    });
    expect(webLogin(webRead("outlook@uw"))).toBe("outlook@uw");
    expect(webLogin("dump@gmail.com")).toBeNull();
  });

  it("accounts.json names it: inbox web plus the profile", () => {
    const file = join(mkdtempSync(join(tmpdir(), "web-inbox-")), "accounts.json");
    writeFileSync(
      file,
      JSON.stringify([
        { address: "W3@uni.example", at: "microsoft", profile: "outlook@uw", inbox: "web" },
        { address: "x@gmail.com", profile: "google@x" },
      ]),
    );
    expect([...webInboxes(file)]).toEqual([["w3@uni.example", "outlook@uw"]]);
    expect(webInboxes(join(file, "..", "none.json")).size).toBe(0);
  });

  it("a code read on that route asks the mailbox's reader, picks the page's company", async () => {
    const asked: string[] = [];
    const rows = inboxRows([{ Body: { Conversations: [DELL, GH] } }]);
    const reader = {
      recent: async (inbox: string, since: Date): Promise<Message[]> => {
        asked.push(inbox);
        return rows.filter((m) => m.at >= since);
      },
    };
    const source = messageSource({ kind: "email", reader, route: (a) => inboxRoute(a, o) });
    const cred = { username: "w3@uni.example", password: "-", recoveryCodes: [], passkeys: [] };
    const req = { site: "mail", kind: "email" as const, since: new Date("2026-12-04T21:00:00Z") };
    expect(await source.get({ ...req, prefer: ["dell"] }, cred)).toBe("235177");
    expect(await source.get({ ...req, prefer: ["hudson"] }, cred)).toBe("Xb7kQ2mZ");
    expect(asked).toEqual(["web:outlook@uw", "web:outlook@uw"]);
  });

  it("a mailbox read that fails (busy, signed out) falls to the forward for that poll", async () => {
    const asked: string[] = [];
    const reader = {
      recent: async (inbox: string): Promise<Message[]> => {
        asked.push(inbox);
        if (inbox.startsWith("web:")) throw new Error("profile microsoft@uw is open in pid 1");
        return [
          {
            from: "Dell <d@dell.com>",
            subject: "Confirm your identity",
            text: "pass code : 235177",
            at: new Date("2026-12-04T22:38:53Z"),
          },
        ];
      },
    };
    const source = messageSource({ kind: "email", reader, route: (a) => inboxRoute(a, o) });
    const cred = { username: "w3@uni.example", password: "-", recoveryCodes: [], passkeys: [] };
    const req = { site: "mail", kind: "email" as const, since: new Date("2026-12-04T22:00:00Z") };
    expect(await source.get(req, cred)).toBe("235177");
    expect(asked).toEqual(["web:outlook@uw", "dump@gmail.com"]);
  });
});
