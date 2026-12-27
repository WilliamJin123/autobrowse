import { describe, expect, it } from "vitest";
import { googleOauthConsent } from "../src/browser/flows/oauth-consent.js";
import { httpClient } from "../src/clients/http.js";
import { memorySink } from "../src/deps/sink.js";
import { siteFacade, youtube } from "../src/sites/index.js";
import { fakeBrowser, fakeFetch } from "./fakes.js";

/** A token that owns `channel`, and a facade over it with whatever env the test wants. */
function facade(channel: string, env: Record<string, string>) {
  const calls: string[] = [];
  // A distinct bearer per facade: the channel lookup is remembered per token.
  const token = `at-${channel}-${Math.random().toString(36).slice(2)}`;
  const api = fakeFetch(({ url }) => {
    if (url.host === "oauth2.googleapis.com")
      return { body: { access_token: token, expires_in: 3600 } };
    calls.push(url.pathname);
    if (url.pathname === "/youtube/v3/channels") return { body: { items: [{ id: channel }] } };
    return { body: { id: "posted" } };
  });
  const sites = siteFacade([youtube], {
    http: httpClient({ fetch: api.fetch }),
    env: (n) => env[n],
    sink: memorySink(),
    runner: fakeBrowser([]),
    flow: () => null,
  });
  return { sites, calls };
}

const KEYS = {
  YOUTUBE_OAUTH_CLIENT_ID: "cid",
  YOUTUBE_OAUTH_CLIENT_SECRET: "cs",
  YOUTUBE_REFRESH_TOKEN: "rt",
};
const comment = {
  part: "snippet",
  snippet: { videoId: "v1", topLevelComment: { snippet: { textOriginal: "hi" } } },
};

describe("youtube writes stay on the configured channel", () => {
  it("refuses when the token is on another channel", async () => {
    const { sites } = facade("UC-personal", { ...KEYS, YOUTUBE_CHANNEL_ID: "UC-wren" });
    await expect(
      sites.call("youtube", "POST", "/youtube/v3/commentThreads", comment),
    ).rejects.toThrow(/UC-personal, not YOUTUBE_CHANNEL_ID=UC-wren/);
  });

  it("refuses when no channel is configured at all", async () => {
    const { sites } = facade("UC-personal", { ...KEYS });
    await expect(
      sites.call("youtube", "POST", "/youtube/v3/commentThreads", comment),
    ).rejects.toThrow(/set YOUTUBE_CHANNEL_ID/);
  });

  it("writes when they match, and looks the channel up once", async () => {
    const { sites, calls } = facade("UC-wren", { ...KEYS, YOUTUBE_CHANNEL_ID: "UC-wren" });
    await sites.call("youtube", "POST", "/youtube/v3/commentThreads", comment);
    await sites.call("youtube", "POST", "/youtube/v3/commentThreads", comment);
    expect(calls.filter((p) => p === "/youtube/v3/channels")).toHaveLength(1);
  });

  it("leaves reads alone", async () => {
    const { sites } = facade("UC-personal", { ...KEYS });
    await expect(
      sites.call("youtube", "GET", "/youtube/v3/videos", { part: "statistics", id: "v1" }),
    ).resolves.toBeDefined();
  });
});

describe("two channels on one login: `address/Channel title`", () => {
  const SEAT = "w@wren.com/Wren Review";
  const SHARED = { ...KEYS, YOUTUBE_CHANNEL_ID: "UC-wren" };
  const OWN = {
    YOUTUBE_OAUTH_CLIENT_ID__W_WREN_COM_WREN_REVIEW: "cid-2",
    YOUTUBE_OAUTH_CLIENT_SECRET__W_WREN_COM_WREN_REVIEW: "cs-2",
    YOUTUBE_REFRESH_TOKEN__W_WREN_COM_WREN_REVIEW: "rt-2",
  };
  /** Each refresh token owns one channel; the mint says which client asked. */
  function world(env: Record<string, string>) {
    const mints: Array<{ client: string | null; refresh: string | null }> = [];
    const wrote: string[] = [];
    const n = Math.random().toString(36).slice(2);
    const api = fakeFetch(({ url, body, headers, method }) => {
      if (url.host === "oauth2.googleapis.com") {
        const f = new URLSearchParams(body ?? "");
        mints.push({ client: f.get("client_id"), refresh: f.get("refresh_token") });
        return { body: { access_token: `${f.get("refresh_token")}-${n}`, expires_in: 3600 } };
      }
      const second = headers.get("authorization")?.startsWith("Bearer rt-2-");
      if (url.pathname === "/youtube/v3/channels")
        return { body: { items: [{ id: second ? "UC-review" : "UC-wren" }] } };
      if (method !== "GET") wrote.push(second ? "UC-review" : "UC-wren");
      return { body: { id: "posted" } };
    });
    const sites = siteFacade([youtube], {
      http: httpClient({ fetch: api.fetch }),
      env: (name) => env[name],
      sink: memorySink(),
      runner: fakeBrowser([]),
      flow: () => null,
    });
    const write = (account?: string) =>
      sites.call("youtube", "POST", "/youtube/v3/commentThreads", comment, account);
    return { write, mints, wrote };
  }

  it("mints from the channel's own client and token, and writes on its channel; the shared pair is untouched", async () => {
    const w = world({
      ...SHARED,
      ...OWN,
      YOUTUBE_CHANNEL_ID__W_WREN_COM_WREN_REVIEW: "UC-review",
    });
    await w.write(SEAT);
    await w.write();
    expect(w.mints).toEqual([
      { client: "cid-2", refresh: "rt-2" },
      { client: "cid", refresh: "rt" },
    ]);
    expect(w.wrote).toEqual(["UC-review", "UC-wren"]);
  });

  it("refuses a named channel with no channel id of its own: the shared id never stands in", async () => {
    // Even when the token is on the shared channel: the caller asked for the other one.
    const w = world({
      ...SHARED,
      ...OWN,
      YOUTUBE_REFRESH_TOKEN__W_WREN_COM_WREN_REVIEW: "rt-shared-channel",
    });
    await expect(w.write(SEAT)).rejects.toThrow(/set YOUTUBE_CHANNEL_ID__W_WREN_COM_WREN_REVIEW/);
    expect(w.wrote).toEqual([]);
  });

  it("refuses when the named channel's token is on another channel", async () => {
    const w = world({
      ...SHARED,
      ...OWN,
      YOUTUBE_CHANNEL_ID__W_WREN_COM_WREN_REVIEW: "UC-other",
    });
    await expect(w.write(SEAT)).rejects.toThrow(
      /UC-review, not YOUTUBE_CHANNEL_ID__W_WREN_COM_WREN_REVIEW=UC-other/,
    );
    expect(w.wrote).toEqual([]);
  });

  it("half a client of its own is no client: it never borrows the other half", async () => {
    const { YOUTUBE_OAUTH_CLIENT_SECRET__W_WREN_COM_WREN_REVIEW: _, ...half } = OWN;
    const w = world({
      ...SHARED,
      ...half,
      YOUTUBE_CHANNEL_ID__W_WREN_COM_WREN_REVIEW: "UC-review",
    });
    await expect(w.write(SEAT)).rejects.toMatchObject({ status: 501 });
    expect(w.mints).toEqual([]);
  });

  it("a browser leg runs in the login's profile and is handed the named channel's id", async () => {
    const ran: unknown[] = [];
    const sites = siteFacade([youtube], {
      http: httpClient({ fetch: fakeFetch(() => ({ body: {} })).fetch }),
      env: (n) =>
        ({
          YOUTUBE_CHANNEL_ID: "UC-wren",
          YOUTUBE_CHANNEL_ID__W_WREN_COM_WREN_REVIEW: "UC-review",
        })[n],
      sink: memorySink(),
      runner: {
        run: async (flow: { site: string }, input: { channel?: string }) => {
          ran.push([flow.site, input.channel]);
          return { url: null };
        },
      } as never,
      flow: () =>
        ({ site: "google", name: "youtube-community-post", run: async () => ({}) }) as never,
      providerOf: () => "google",
      profileFor: async (_at: string, who: string) => (who === "w@wren.com" ? "google@wren" : null),
    });
    await sites.call("youtube", "POST", "/studio/communityPosts", { text: "hi" }, SEAT);
    expect(ran).toEqual([["google@wren", "UC-review"]]);
  });

  it("consents with its own client, in the login's profile, and keeps the token under its own names", async () => {
    const port = 9417;
    const asked: Array<Record<string, unknown>> = [];
    const profiles: string[] = [];
    const browser = fakeBrowser([]);
    browser.on(googleOauthConsent, async (input) => {
      const u = new URL(input.url);
      asked.push({ ...input, url: u.searchParams.get("client_id") });
      await fetch(
        `http://127.0.0.1:${port}/oauth/callback?code=c&state=${u.searchParams.get("state")}`,
      );
      return { landed: "" };
    });
    const { YOUTUBE_REFRESH_TOKEN__W_WREN_COM_WREN_REVIEW: _, ...client } = OWN;
    const env: Record<string, string> = client;
    const sites = siteFacade([youtube], {
      http: httpClient({
        fetch: fakeFetch(() => ({ body: { access_token: "at", refresh_token: "rt-2" } })).fetch,
      }),
      env: (n) => env[n],
      sink: memorySink(),
      runner: browser,
      flow: (name) => (name === "google/oauth-consent" ? googleOauthConsent : null),
      oauthPort: port,
      profileFor: async (_at, who) => {
        profiles.push(who);
        return "google@wren";
      },
    });
    await expect(sites.setup("youtube", "consent", SEAT)).resolves.toEqual({
      made: ["YOUTUBE_REFRESH_TOKEN__W_WREN_COM_WREN_REVIEW"],
    });
    expect(asked).toEqual([{ url: "cid-2", account: "w@wren.com", channel: "Wren Review" }]);
    expect(profiles).toEqual(["w@wren.com"]);
  });
});

describe("a browser leg runs as the site's own account", () => {
  it("re-sites the flow at the profile that holds it", async () => {
    let ranAs = "";
    const sites = siteFacade([youtube], {
      http: httpClient({ fetch: fakeFetch(() => ({ body: {} })).fetch }),
      env: () => undefined,
      sink: memorySink(),
      runner: {
        run: async (flow: { site: string }) => {
          ranAs = flow.site;
          return { url: null };
        },
      } as never,
      flow: (name: string) =>
        name === "google/youtube-community-post"
          ? ({ site: "google", name: "youtube-community-post", run: async () => ({}) } as never)
          : null,
      accountFor: async () => "william@wrenautomation.com",
      providerOf: () => "google",
      profileFor: async (at: string, who: string) =>
        at === "google" && who === "william@wrenautomation.com" ? "google-admin" : null,
    });
    await sites.call("youtube", "POST", "/studio/communityPosts", { text: "hi" });
    expect(ranAs).toBe("google-admin");
  });
});
