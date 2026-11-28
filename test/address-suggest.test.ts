import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addressSuggest,
  addressTarget,
  googleSearch,
  parseGoogle,
} from "../src/browser/address-suggest.js";
import { writeHistory } from "./history-fixture.js";

describe("address target", () => {
  it.each([
    ["example.com", "https://example.com"],
    ["news.ycombinator.com/item?id=1", "https://news.ycombinator.com/item?id=1"],
    ["localhost:3000", "http://localhost:3000"],
    ["127.0.0.1:8080/x", "http://127.0.0.1:8080/x"],
    ["https://a.example/b", "https://a.example/b"],
    ["about:blank", "about:blank"],
    ["  example.com  ", "https://example.com"],
  ])("opens %s as %s", (typed, url) => {
    expect(addressTarget(typed)).toBe(url);
  });

  it.each([["hello world"], ["foo"], ["a.b c"], ["javascript:alert(1)"], ["what is 2+2?"]])(
    "searches Google for %s",
    (typed) => {
      expect(addressTarget(typed)).toBe(googleSearch(typed.trim()));
    },
  );

  it("opens nothing for an empty field", () => {
    expect(addressTarget("   ")).toBeNull();
  });
});

describe("Google's reply", () => {
  it("reads searches and sites", () => {
    const rows = parseGoogle([
      "git",
      ["github", "https://github.com/", "git commands"],
      ["", "GitHub", ""],
      [],
      { "google:suggesttype": ["QUERY", "NAVIGATION", "QUERY"] },
    ]);
    expect(rows).toEqual([
      { kind: "search", url: googleSearch("github"), title: "github" },
      { kind: "site", url: "https://github.com/", title: "GitHub" },
      { kind: "search", url: googleSearch("git commands"), title: "git commands" },
    ]);
  });

  it("takes a reply of another shape as nothing", () => {
    expect(parseGoogle({})).toEqual([]);
    expect(parseGoogle(["q", "x"])).toEqual([]);
  });
});

describe("address suggestions", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ab-suggest-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("ranks typed before visited, host starts before word matches, and fills the top host", async () => {
    writeHistory(dir, [
      { url: "https://gitlab.com/", title: "GitLab", visits: 50 },
      { url: "https://github.com/", title: "GitHub", visits: 5, typed: 4 },
      { url: "https://docs.example/git-intro", title: "A git intro", visits: 90 },
      { url: "https://hidden.example/git", title: "git", visits: 99, hidden: 1 },
    ]);
    const s = addressSuggest({ profileDir: dir, google: false });
    const r = await s.suggest("git");
    expect(r.rows.map((x) => x.url)).toEqual([
      "https://github.com/",
      "https://gitlab.com/",
      "https://docs.example/git-intro",
      googleSearch("git"),
    ]);
    expect(r.rows[0]?.kind).toBe("history");
    expect(r.inline).toBe("github.com");
  });

  it("fills a path once the host is typed, and nothing from a word match", async () => {
    writeHistory(dir, [
      { url: "https://www.github.com/acme/repo", title: "repo", typed: 1 },
      { url: "https://news.example/", title: "Daily digest" },
    ]);
    const s = addressSuggest({ profileDir: dir, google: false });
    expect((await s.suggest("github.com/a")).inline).toBe("github.com/acme/repo");
    const d = await s.suggest("digest");
    expect(d.inline).toBeNull();
    expect(d.rows[0]?.url).toBe("https://news.example/");
  });

  it("reads History at most every 10 minutes", async () => {
    let t = 0;
    writeHistory(dir, [{ url: "https://one.example/" }]);
    const s = addressSuggest({ profileDir: dir, google: false, now: () => t });
    expect((await s.suggest("two")).rows.filter((x) => x.kind === "history")).toHaveLength(0);
    writeHistory(dir, [{ url: "https://two.example/" }]);
    t += 9 * 60_000;
    expect((await s.suggest("two")).rows.filter((x) => x.kind === "history")).toHaveLength(0);
    t += 2 * 60_000;
    expect((await s.suggest("two")).rows[0]?.url).toBe("https://two.example/");
  });

  it("works with no profile and no History", async () => {
    const r = await addressSuggest({ profileDir: join(dir, "none"), google: false }).suggest(
      "hi there",
    );
    expect(r).toEqual({
      rows: [{ kind: "search", url: googleSearch("hi there"), title: "hi there" }],
      inline: null,
    });
  });

  it("sends Google only the typed words, and nothing when it is off or the text is an address", async () => {
    writeHistory(dir, [{ url: "https://github.com/", title: "GitHub", typed: 1 }]);
    const fetch = vi.fn(async (_u: string | URL | Request) =>
      Response.json([
        "git",
        ["git", "github.com", "git rebase"],
        [],
        [],
        { "google:suggesttype": ["QUERY", "NAVIGATION", "QUERY"] },
      ]),
    );
    const on = addressSuggest({
      profileDir: dir,
      google: true,
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    const r = await on.suggest(" git ");
    expect(fetch).toHaveBeenCalledTimes(1);
    const u = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(u.host).toBe("suggestqueries.google.com");
    expect(u.searchParams.get("q")).toBe("git");
    expect(u.searchParams.get("client")).toBe("chrome");
    // the history row covers github.com: no second row for it
    expect(r.rows.map((x) => `${x.kind} ${x.title}`)).toEqual([
      "history GitHub",
      "search git",
      "search git rebase",
    ]);

    await on.suggest("example.com/path");
    expect(fetch).toHaveBeenCalledTimes(1);

    const off = addressSuggest({
      profileDir: dir,
      google: false,
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    await off.suggest("git");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps history when Google fails", async () => {
    writeHistory(dir, [{ url: "https://github.com/", typed: 1 }]);
    const s = addressSuggest({
      profileDir: dir,
      google: true,
      fetch: (async () => {
        throw new Error("offline");
      }) as typeof globalThis.fetch,
    });
    const r = await s.suggest("gith");
    expect(r.rows[0]?.url).toBe("https://github.com/");
    expect(r.inline).toBe("github.com");
  });
});
