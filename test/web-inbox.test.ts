/** WA-1583, WA-1588: an address read in its signed-in mailbox (Outlook on the web), raced with its forward. */
import { existsSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Message, typedInMemory } from "../src/auth/codes.js";
import { inboxRows, OUTLOOK_MAIL, outlookInbox } from "../src/browser/flows/outlook-inbox.js";
import { mailbox } from "../src/mail/mailbox.js";
import { mailSpecs, sourceOf } from "../src/mail/registry.js";
import { keepState, outlookReader, WEB_LIST_FRESH_MS } from "../src/mail/sources/outlook-web.js";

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

describe("outlookInbox", () => {
  it("opens the mailbox with no wall check: code mail in the list is no wall (WA-1626)", async () => {
    let handler: ((res: unknown) => void) | undefined;
    const opened: unknown[] = [];
    let url = "about:blank";
    const body = JSON.stringify({ Body: { Conversations: [GH] } });
    const fp = {
      page: {
        on: (_: string, h: (res: unknown) => void) => {
          handler = h;
        },
        off: () => {},
      },
      url: () => url,
      wait: async () => {},
      human: (why: string) => {
        throw new Error(why);
      },
      async open(to: string, o?: unknown) {
        opened.push([to, o]);
        url = to;
        handler?.({
          url: () => "https://outlook.cloud.microsoft/owa/service.svc?action=FindConversation",
          status: () => 200,
          text: async () => body,
        });
      },
    };
    // biome-ignore lint/suspicious/noExplicitAny: a fake page with only what the flow reads
    const out = await outlookInbox.run(fp as any, {});
    expect(opened).toEqual([[OUTLOOK_MAIL, { allowWall: true }]]);
    expect(out.messages.map((m) => m.subject)).toEqual([GH.ConversationTopic]);
  });
});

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

describe("the outlook-web source", () => {
  const W3 = "w3@uni.example";
  const list = [
    {
      address: W3,
      mail: [
        { via: "outlook-web", profile: "outlook@uw" },
        { via: "forward", inbox: "dump@gmail.com" },
      ],
    },
  ];
  const DELL_MAIL: Message = {
    from: "Dell <d@dell.com>",
    subject: "Confirm your identity",
    text: "pass code : 235177",
    at: new Date("2026-12-04T22:38:53Z"),
  };

  it("a code read asks the mailbox, picks the page's company", async () => {
    const asked: string[] = [];
    const rows = inboxRows([{ Body: { Conversations: [DELL, GH] } }]);
    const box = mailbox({
      specs: (a) => mailSpecs(a, list, { env: () => undefined, workspaceDomain: null }),
      context: (address) => ({
        address,
        gmail: { recent: async () => [] },
        outlook: async (profile, since) => {
          asked.push(profile);
          return rows.filter((m) => m.at >= since);
        },
      }),
      spent: typedInMemory(),
    });
    const since = new Date("2026-12-04T21:00:00Z");
    expect(await box.code("W3@Uni.example", { since, prefer: ["dell"] })).toBe("235177");
    expect(await box.code(W3, { since, prefer: ["hudson"] })).toBe("Xb7kQ2mZ");
    expect(asked).toEqual(["outlook@uw", "outlook@uw"]);
  });

  it("a mailbox that throws (busy, signed out) is skipped; the forward answers", async () => {
    const asked: string[] = [];
    const box = mailbox({
      specs: (a) => mailSpecs(a, list, { env: () => undefined, workspaceDomain: null }),
      context: (address) => ({
        address,
        gmail: {
          recent: async (inbox, _since, o) => {
            asked.push(`${inbox} to:${o?.to}`);
            return [DELL_MAIL];
          },
        },
        outlook: async () => {
          throw new Error("profile microsoft@uw is open in pid 1");
        },
      }),
      spent: typedInMemory(),
    });
    expect(await box.code(W3, { since: new Date("2026-12-04T22:00:00Z") })).toBe("235177");
    expect(asked).toEqual([`dump@gmail.com to:${W3}`]);
  });

  it("with no browser here (the box) the source says so, and the others still read", async () => {
    const src = sourceOf(
      { via: "outlook-web", profile: "outlook@uw" },
      {
        address: W3,
        gmail: { recent: async () => [] },
      },
    );
    expect(src.id).toBe("outlook-web(outlook@uw)");
    expect(src.everyMs).toBe(10_000);
    await expect(src.read({ since: new Date(0) })).rejects.toThrow(/no browser here/);
  });

  it("asks within 2 s share one read; a busy profile reads the list another process left", async () => {
    const dir = mkdtempSync(join(tmpdir(), "web-inbox-"));
    let t = 1_000_000;
    let runs = 0;
    const rows = inboxRows([{ Body: { Conversations: [DELL] } }]);
    const read = outlookReader({
      dir,
      now: () => t,
      busy: () => true,
      run: async () => {
        runs++;
        return rows;
      },
    });
    const since = new Date(0);
    await Promise.all([read("outlook@uw", since), read("outlook@uw", since)]);
    expect(runs).toBe(1);
    // another process: its run throws (the profile is open), the file is fresh
    const other = outlookReader({
      dir,
      now: () => t,
      busy: () => true,
      sleep: async () => {},
      run: async () => {
        throw new Error("profile open in pid 1");
      },
    });
    expect((await other("outlook@uw", since)).map((m) => m.subject)).toEqual([
      "Confirm your identity",
    ]);
    t += WEB_LIST_FRESH_MS + 3_000;
    await expect(other("outlook@uw", since)).rejects.toThrow(/pid 1/);
  });

  describe("a busy profile with a stale list", () => {
    const BUSY = new Error("profile microsoft@uw is open in pid 1 (explore:9233)");
    const STATE = { cookies: [], origins: [] };
    const rows = inboxRows([{ Body: { Conversations: [DELL] } }]);
    const since = new Date(0);
    const setup = (run: (profile: string, state?: unknown) => Promise<Message[]>) => {
      const dir = mkdtempSync(join(tmpdir(), "web-inbox-"));
      const t = 1_000_000;
      const read = outlookReader({
        dir,
        now: () => t,
        busy: (e) => e === BUSY,
        sleep: async () => {},
        run: (profile, state) => run(profile, state),
      });
      return { dir, read };
    };

    it("reads once in a throwaway browser from the saved state; the list is then shared", async () => {
      const asked: unknown[] = [];
      const { dir, read } = setup(async (_p, state) => {
        asked.push(state);
        if (!state) throw BUSY;
        return rows;
      });
      keepState(dir, "outlook@uw", STATE);
      expect((await read("outlook@uw", since)).map((m) => m.subject)).toEqual([
        "Confirm your identity",
      ]);
      expect(asked).toEqual([undefined, STATE]);
      // the throwaway read left a fresh list: another process reads the file, runs no browser
      const other = outlookReader({
        dir,
        now: () => 1_000_000,
        busy: (e) => e === BUSY,
        run: async () => {
          throw BUSY;
        },
      });
      expect((await other("outlook@uw", since)).length).toBe(1);
      // the claim is released
      expect(existsSync(join(dir, "outlook@uw.claim"))).toBe(false);
    });

    it("keeps the busy error with no saved state", async () => {
      const { read } = setup(async () => {
        throw BUSY;
      });
      await expect(read("outlook@uw", since)).rejects.toThrow(/pid 1/);
    });

    it("keeps the busy error when the throwaway read fails (signed out)", async () => {
      const { dir, read } = setup(async (_p, state) => {
        throw state ? new Error("Outlook is signed out here") : BUSY;
      });
      keepState(dir, "outlook@uw", STATE);
      await expect(read("outlook@uw", since)).rejects.toThrow(/pid 1/);
      expect(existsSync(join(dir, "outlook@uw.claim"))).toBe(false);
    });

    it("runs no throwaway browser for an error that is not a busy profile", async () => {
      let runs = 0;
      const { dir, read } = setup(async () => {
        runs++;
        throw new Error("net::ERR_INTERNET_DISCONNECTED");
      });
      keepState(dir, "outlook@uw", STATE);
      await expect(read("outlook@uw", since)).rejects.toThrow(/ERR_INTERNET/);
      expect(runs).toBe(1);
    });

    it("one throwaway read at a time: a held claim keeps the busy error", async () => {
      let runs = 0;
      const { dir, read } = setup(async (_p, state) => {
        runs++;
        if (!state) throw BUSY;
        return rows;
      });
      keepState(dir, "outlook@uw", STATE);
      writeFileSync(join(dir, "outlook@uw.claim"), "");
      await expect(read("outlook@uw", since)).rejects.toThrow(/pid 1/);
      expect(runs).toBe(1);
    });

    it("waits in line: a held claim gives the next list its holder writes, with no second browser", async () => {
      const dir = mkdtempSync(join(tmpdir(), "web-inbox-"));
      const t = 1_000_000;
      let runs = 0;
      let naps = 0;
      keepState(dir, "outlook@uw", STATE);
      writeFileSync(join(dir, "outlook@uw.claim"), "");
      const read = outlookReader({
        dir,
        now: () => t,
        busy: (e) => e === BUSY,
        run: async () => {
          runs++;
          throw BUSY;
        },
        sleep: async () => {
          if (++naps === 3)
            writeFileSync(
              join(dir, "outlook@uw.json"),
              JSON.stringify({ at: t, messages: [DELL_MAIL] }),
            );
        },
      });
      expect((await read("outlook@uw", since)).map((m) => m.subject)).toEqual([DELL_MAIL.subject]);
      expect([runs, naps]).toEqual([1, 3]);
    });

    it("keeps the sign-in state private (0600)", () => {
      const dir = mkdtempSync(join(tmpdir(), "web-inbox-"));
      keepState(dir, "outlook@uw", STATE);
      expect(statSync(join(dir, "outlook@uw.state.json")).mode & 0o777).toBe(0o600);
    });
  });
});
