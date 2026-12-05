import { describe, expect, it } from "vitest";
import { mailMatch } from "../src/app/cli-apply.ts";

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
