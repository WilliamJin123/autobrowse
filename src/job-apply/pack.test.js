import assert from "node:assert/strict";
import { test } from "vitest";
import { bankFrom, match, siteOf } from "./index.js";
import { STARTER } from "./starter.js";

const yesNo = (label) => ({ label, required: true, options: ["Yes", "No"] });

test("status guard: no U.S. status in the profile, a citizen question never takes Yes", () => {
  const bank = bankFrom([{ pattern: "citizen", answer: "Yes" }]);
  assert.equal(match([yesNo("Are you a U.S. citizen?")], bank, "US").filled.length, 0);
});
test("status guard: a U.S. citizen in the profile answers Yes", () => {
  const bank = bankFrom([{ pattern: "citizen", answer: "Yes" }], { status: ["us_citizen"] });
  assert.equal(match([yesNo("Are you a U.S. citizen?")], bank, "US").filled[0].answer, "Yes");
});
test("starter: a U.S. citizen says Yes to U.S. status, never to another country's permanent residence", () => {
  const bank = bankFrom(STARTER, { status: ["us_citizen"], us_citizen_or_pr: "Yes" });
  const ask = (label) => match([yesNo(label)], bank, "US").filled[0]?.answer;
  assert.equal(ask("Are you a U.S. citizen or permanent resident?"), "Yes");
  assert.equal(ask("Are you a lawful permanent resident of the United States?"), "Yes");
  assert.notEqual(ask("Are you a Singapore permanent resident?"), "Yes");
});
test("SECRET: takes the profile value; a missing one leaves the field open", () => {
  const bank = bankFrom(
    [
      { pattern: "first name", answer: "SECRET:first_name" },
      { pattern: "phone", answer: "SECRET:phone" },
    ],
    { first_name: "Ada" },
  );
  const r = match(
    [
      { label: "First name", required: true },
      { label: "Phone", required: true },
    ],
    bank,
    "US",
  );
  assert.equal(r.filled[0].answer, "Ada");
  assert.deepEqual(r.open, ["Phone"]);
});
test("a GPA box takes prefs.gpa", () => assert.equal(bankFrom([], { gpa: 3.7 }).prefs.gpa, "3.7"));
test("siteOf: each ATS link finds its flow; an unknown host has none", () => {
  assert.equal(siteOf("https://job-boards.greenhouse.io/acme/jobs/123")?.site, "greenhouse");
  assert.equal(siteOf("https://jobs.ashbyhq.com/acme/abc")?.site, "ashby");
  assert.equal(siteOf("https://jobs.lever.co/acme/abc")?.site, "lever");
  assert.equal(siteOf("https://example.com/careers/1"), null);
});
test("a SECRET: field the profile lacks blanks the whole answer", () => {
  const bank = bankFrom([{ pattern: "address", answer: "SECRET:street, SECRET:city" }], {
    city: "Austin",
  });
  assert.deepEqual(match([{ label: "Address", required: true }], bank, "US").open, ["Address"]);
});
