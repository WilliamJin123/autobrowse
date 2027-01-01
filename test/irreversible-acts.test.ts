/** Acts a rerun must never redo carry the irreversible mark: the runner's done-ledger keys on it. */
import { describe, expect, it } from "vitest";
import { calcomApiKey } from "../src/browser/flows/calcom-api-key.js";
import { npmCreateOrg } from "../src/browser/flows/npm-create-org.js";
import { fakeSite } from "./site-fakes.js";

describe("calcom api-key", () => {
  it("the mint is irreversible: a rerun after a crash never makes a second key", async () => {
    const site = fakeSite(
      { keys: { has: ["button:New", "textbox:Name this key", "button:Create"] } },
      "keys",
    );
    const key = `cal_live_${"a".repeat(24)}`;
    Object.assign(site.fp, {
      page: {
        getByRole: (role: string) =>
          role === "combobox" ? { isVisible: async () => false } : { inputValue: async () => key },
      },
    });
    await calcomApiKey.run(site.fp, { name: "probe" });
    expect(site.marked).toEqual(["mint the key"]);
  });
});

describe("npm create-org", () => {
  const run = async (start: "form" | "ours") => {
    const site = fakeSite(
      {
        form: {
          url: "https://www.npmjs.com/org/create",
          has: ["id:create_orgScope", "button:Create"],
          on: { "click button:Create": "made" },
        },
        made: { url: "https://www.npmjs.com/org/acme/invite", has: [] },
        ours: { url: "https://www.npmjs.com/settings/acme/members", has: [], text: "Members" },
      },
      start,
    );
    const out = await npmCreateOrg.run(site.fp, { name: "acme" });
    return { out, marked: site.marked };
  };

  it("makes once, marked irreversible: the name is fixed once made", async () => {
    expect(await run("form")).toEqual({
      out: { org: "acme", existed: false },
      marked: ["the free plan: unlimited public packages"],
    });
  });

  it("an org we already own is read, not remade", async () => {
    expect((await run("ours")).marked).toEqual([]);
  });
});
