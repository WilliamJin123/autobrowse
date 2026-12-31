import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineFlow } from "../src/browser/flow.js";
import { httpClient } from "../src/clients/http.js";
import { memorySink } from "../src/deps/sink.js";
import { linkedin, linkedinPages, siteFacade } from "../src/sites/index.js";
import { fakeBrowser, fakeFetch } from "./fakes.js";

const org = "urn:li:organization:42";
const post = "urn:li:share:7";

/** `linkedin` with the member token, and the Pages app's token when `pages` is set. */
const stats = defineFlow<{ urn: string }, { $read: string }>({
  site: "linkedin",
  name: "post-stats",
  async run() {
    return { $read: "page" };
  },
});

function facade(pages: boolean, quota = Infinity, headers429: Record<string, string> = {}) {
  let left = quota;
  const api = fakeFetch(({ url, headers }) => {
    const bearer = headers.get("authorization");
    if (left-- <= 0)
      return {
        status: 429,
        body: { message: "Resource level throttle APPLICATION DAY limit" },
        headers: headers429,
      };
    if (url.pathname === "/rest/posts") return { body: { elements: [], bearer } };
    if (url.pathname.startsWith("/rest/socialActions/")) return { body: { bearer } };
    return { status: 404 };
  });
  const env: Record<string, string> = {
    LINKEDIN_ACCESS_TOKEN: "member",
    ...(pages ? { LINKEDIN_PAGES_ACCESS_TOKEN: "page" } : {}),
  };
  const browser = fakeBrowser([]);
  browser.on(stats, async () => ({ $read: "page" }));
  const sites = siteFacade([linkedin, linkedinPages], {
    http: httpClient({ fetch: api.fetch }),
    env: (n) => env[n],
    sink: memorySink(),
    runner: browser,
    flow: (n) => (n === "linkedin/post-stats" ? (stats as never) : null),
  });
  return { sites, api };
}

describe("linkedin Page routes on the Pages app's token (WA-1311)", () => {
  it("a Page's posts and counts go by the API with the Pages token", async () => {
    const { sites } = facade(true);
    expect(
      await sites.call("linkedin", "GET", "/rest/posts", { author: org, count: "5" }),
    ).toMatchObject({ bearer: "Bearer page" });
    expect(
      await sites.call("linkedin", "GET", `/rest/socialActions/${encodeURIComponent(post)}`, {}),
    ).toEqual({ bearer: "Bearer page" });
    const row = await sites.status("linkedin");
    expect(
      row.routes.find((r) => r.method === "GET" && r.path === "/rest/socialActions/{urn}"),
    ).toMatchObject({ via: "api" });
  });

  it("a member's own posts still lack r_member_social: no API call with either token", async () => {
    const { sites, api } = facade(true);
    await sites
      .call("linkedin", "GET", "/rest/posts", { author: "urn:li:person:abc" })
      .catch(() => null);
    expect(api.calls).toEqual([]);
  });

  it("no Pages token: the member token is never sent for a Page grant", async () => {
    const { sites, api } = facade(false);
    await sites.call("linkedin", "GET", "/rest/posts", { author: org }).catch(() => null);
    expect(api.calls).toEqual([]);
  });

  it("a 429 (the app's day spent) reads by the browser, and the API rests till UTC midnight", async () => {
    const { sites, api } = facade(true, 0);
    const path = `/rest/socialActions/${encodeURIComponent(post)}`;
    expect(await sites.call("linkedin", "GET", path, {})).toEqual({ $read: "page" });
    const first = api.calls.length; // the client's own 429 retries
    expect(await sites.call("linkedin", "GET", path, {})).toEqual({ $read: "page" });
    expect(api.calls.length).toBe(first);
  });

  describe("how long a 429 rests the API", () => {
    const at = Date.parse("2026-12-31T09:00:00Z");
    beforeEach(() => void vi.useFakeTimers({ now: at, toFake: ["Date"] }));
    afterEach(() => void vi.useRealTimers());
    /** Seconds the token's key and the route's key stay open after one 429 with `headers`. */
    const rests = async (headers: Record<string, string>) => {
      const { sites } = facade(true, 0, headers);
      await sites.call("linkedin", "GET", `/rest/socialActions/${encodeURIComponent(post)}`, {});
      return (sites.breakers?.() ?? []).map(
        (b) => [b.key.split("|")[0], (Date.parse(b.until ?? "") - Date.now()) / 1000] as const,
      );
    };
    const both = (s: number) => [
      ["app", s],
      ["quota", s],
    ];

    it("until the time the API gives: seconds, a date, or X's reset (old code: midnight)", async () => {
      expect(await rests({ "retry-after": "600" })).toEqual(both(600));
      expect(await rests({ "retry-after": "Thu, 31 Dec 2026 11:00:00 GMT" })).toEqual(both(7200));
      expect(await rests({ "x-rate-limit-reset": String(at / 1000 + 900) })).toEqual(both(900));
    });

    it("never past the next UTC midnight, never under 30 s", async () => {
      expect(await rests({ "retry-after": "999999" })).toEqual(both(15 * 3600));
      expect(await rests({ "x-rate-limit-reset": String(at / 1000 - 5) })).toEqual(both(30));
      vi.setSystemTime(Date.parse("2026-12-31T23:59:50Z"));
      expect(await rests({ "retry-after": "600" })).toEqual(both(30));
    }, 30_000);

    it("no time, or one that says nothing: midnight for the token, 15 min for the route", async () => {
      for (const h of [{}, { "retry-after": "soon" }, { "x-rate-limit-reset": "" }])
        expect(await rests(h as Record<string, string>)).toEqual([
          ["app", 15 * 3600],
          ["quota", 900],
        ]);
    }, 30_000);
  });
});
