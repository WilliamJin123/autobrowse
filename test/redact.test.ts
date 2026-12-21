import { describe, expect, it } from "vitest";
import { redactPii } from "../src/recorder/redact.js";

describe("redactPii", () => {
  it("masks a home folder and phones as people write them, not SVG numbers or short values", () => {
    expect(redactPii("at f (/Users/quentin/app.js:1) C:\\Users\\q\\x")).toBe(
      "at f (/Users/<user>/app.js:1) C:\\Users\\<user>\\x",
    );
    expect(redactPii("416.555.0199 or +44 20 7946 0958")).toBe("<phone> or <phone>");
    expect(redactPii("M4 6.505l4 10-10 2.63.827")).toBe("M4 6.505l4 10-10 2.63.827");
    expect(redactPii("Recorded 2026-09-20, call 416-555-0199")).toBe(
      "Recorded 2026-09-20, call <phone>",
    );
  });

  it("masks addresses, phones, IPs and long ids, not short numbers", () => {
    expect(redactPii("a@b.co +1 416 555 0199 192.168.0.1 order 98765432 page 12")).toBe(
      "<email> <phone> <ip> order <id> page 12",
    );
  });
});
