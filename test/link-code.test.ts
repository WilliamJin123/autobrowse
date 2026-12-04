import type { Credential } from "credvault";
import { describe, expect, it } from "vitest";
import type { CodeRequest, CodeSource } from "../src/auth/codes.js";
import { codeAfterLink, codeText } from "../src/auth/link-code.js";

// WA-1575: after the phone link, the site's emailed code follows by text
describe("the code after a phone link", () => {
  const cred = { username: "lana@example.com", password: "x" } as Credential;
  const since = new Date(1_000_000);

  it("asks the account's inbox, the site's mail first, until a code comes", async () => {
    const asked: CodeRequest[] = [];
    let t = since.getTime();
    const source: CodeSource = {
      offers: () => true,
      inbox: () => "lana@example.com",
      get: async (req) => {
        asked.push(req);
        t += 90_000;
        return asked.length < 3 ? null : "482913";
      },
    };
    const got = await codeAfterLink({
      source,
      cred,
      site: "instagram",
      since,
      windowMs: 600_000,
      now: () => t,
    });
    expect(got).toEqual({ code: "482913" });
    expect(asked[0]).toMatchObject({ kind: "email", since, prefer: ["instagram"] });
    expect(codeText("instagram", "lana@example.com", got)).toBe(
      "instagram code for lana@example.com: 482913",
    );
  });

  it("stops at the window, and says when the inbox cannot be read", async () => {
    let t = since.getTime();
    const silent: CodeSource = {
      offers: () => true,
      inbox: () => null,
      get: async () => {
        t += 90_000;
        return null;
      },
    };
    expect(
      await codeAfterLink({
        source: silent,
        cred,
        site: "x",
        since,
        windowMs: 600_000,
        now: () => t,
      }),
    ).toEqual({
      none: "timeout",
    });
    const unread = { ...silent, offers: () => false };
    const got = await codeAfterLink({ source: unread, cred, site: "x", since, windowMs: 1 });
    expect(got).toEqual({ none: "unread" });
    expect(codeText("x", "lana@example.com", got)).toMatch(
      /gmail consent --account lana@example.com/,
    );
  });
});
