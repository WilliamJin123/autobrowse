import { describe, expect, it } from "vitest";
import {
  looksLikeSecretField,
  redactAria,
  redactPii,
  redactRow,
  redactText,
} from "../src/recorder/redact.js";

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

describe("bank fields", () => {
  it("masks a bank field by its label, id or key, not a field that only sounds like one", () => {
    for (const name of [
      "Account number Required",
      "Institution number Required",
      "Transit number Required",
      "Routing number",
      "IBAN",
      "Sort code",
    ])
      expect(looksLikeSecretField({ name }), name).toBe(true);
    for (const id of ["accountNumber", "bank_account_number", "routing-no"])
      expect(looksLikeSecretField({ id }), id).toBe(true);
    for (const name of [
      "Bank name",
      "Account name",
      "Institution",
      "Contract number",
      "Transit stop",
      "Phone number",
    ])
      expect(looksLikeSecretField({ name }), name).toBe(false);
  });

  it("masks the number after its label in free text and JSON", () => {
    expect(redactText('{"bank_name":"X","account_number":"1234567","transitNumber":"01234"}')).toBe(
      '{"bank_name":"X","account_number":"<redacted>","transitNumber":"<redacted>"}',
    );
    expect(redactText("Bank account number: 123-456-789, thanks")).toBe(
      "Bank account number: <redacted>, thanks",
    );
    expect(redactText("pay to GB82 WEST 1234 5698 7654 32 today")).toBe("pay to <redacted> today");
  });

  it("leaves other numbers: a cloud account with no bank near, a contract, an aria ref", () => {
    for (const t of [
      "account number 123456789012 (us-east-1)",
      "bank: contract number 12345",
      '- textbox "Account number" [ref=e1234]',
      "transition: 1234; account number 5678",
      '"name":"Transit number Required"},"prev":"12345ab9"',
      '"name":"Transit number","t":123456',
    ])
      expect(redactText(t), t).toBe(t);
  });

  it("masks a filled bank field in a snapshot row and an aria tree", () => {
    expect(redactRow("input id=acct label=Account number [value=1234567]")).toContain(
      "[value=<redacted>]",
    );
    expect(redactAria('- textbox "Account number Required": 1234567')).not.toContain("1234567");
  });
});
