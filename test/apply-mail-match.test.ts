import { describe, expect, it } from "vitest";
import { mailFirst, mailMatch } from "../src/app/cli-apply.ts";

describe("mailMatch", () => {
  it("company, first word and the tenant's own host parts; no saas/prod", () => {
    expect(mailMatch("GM Financial", "fa-exvu-saasfaprod1")).toBe("GM Financial,GM,exvu");
  });
  it("one-word company once", () => {
    expect(mailMatch("Dell", "eofe")).toBe("Dell,eofe");
  });
  it("nothing known: empty", () => {
    expect(mailMatch()).toBe("");
  });
});

describe("mailFirst", () => {
  it("no address: straight to the file ask", async () => {
    const ask = mailFirst("", async (c, s, o) => `file:${c}:${s}:${o?.tenant}`);
    expect(await ask("Dell", 5, { tenant: "eofe" })).toBe("file:Dell:5:eofe");
  });
});
