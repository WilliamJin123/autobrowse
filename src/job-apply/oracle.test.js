// Ported from careers test/oracle.test.mjs (2026-12-05); codeIn and DRAFT_SAVE stay in careers.
import assert from "node:assert/strict";
import { test } from "vitest";
import { fitOption } from "./answers.js";
import { bankLabel, national, parseLink } from "./sites/oracle.js";

test("parseLink: job and preview links, any case, en and en-US", () => {
  const p = parseLink(
    "https://fa-euxc-saasfaprod1.fa.ocs.oraclecloud.com/hcmui/candidateexperience/en/sites/cx_1/job/18964?utm=x",
  );
  assert.equal(p.host, "fa-euxc-saasfaprod1.fa.ocs.oraclecloud.com");
  assert.equal(p.site, "cx_1");
  assert.equal(p.id, "18964");
  assert.equal(
    p.job,
    "https://fa-euxc-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/cx_1/job/18964",
  );
  assert.equal(p.apply, `${p.job}/apply/email`);
  assert.match(p.api, /recruitingCEJobRequisitionDetails\?.*Id=%2218964%22,siteNumber=cx_1$/);
  assert.equal(
    parseLink(
      "https://ecnf.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en-US/sites/CX/requisitions/preview/301946",
    ).id,
    "301946",
  );
});

test("parseLink: not an Oracle job link", () => {
  assert.equal(parseLink("https://careers.oracle.com/jobs/#en/sites/jobsearch/job/123"), null);
  assert.equal(
    parseLink("https://x.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/jobs"),
    null,
  );
  assert.equal(parseLink(""), null);
});

test("bankLabel: date parts, the Experience prefix, the education level", () => {
  assert.equal(bankLabel({ label: "Start Date *", part: "Month" }), "Start Date Month");
  assert.equal(bankLabel({ label: "Employer Name" }, "Experience"), "Employment: Company Name");
  assert.equal(
    bankLabel({ label: "Start Date", part: "Year" }, "Experience"),
    "Employment: Start Date Year",
  );
  assert.equal(bankLabel({ label: "Degree Level" }, "Education"), "Degree level");
  assert.equal(bankLabel({ label: "School Name" }, "Education"), "School Name");
});

test("fitOption: a region-code list takes the bank's name; a lower-case word is not a code", () => {
  assert.equal(fitOption("Ontario", ["AB", "BC", "ON", "QC"]), "ON");
  assert.equal(fitOption("Ontario", ["ON", "\u0000"]), "ON"); // the judge's unread-list check
  assert.equal(fitOption("Indiana", ["IN", "OH"]), "IN");
  assert.equal(fitOption("Ontario", ["on", "off"]), null);
  assert.equal(fitOption("Oregon", ["ON", "QC"]), null);
});

test("national: the number box beside a dial picker drops the picker's code", () => {
  assert.equal(national("+15875680182", "+1"), "5875680182");
  assert.equal(national("+1 587 568 0182", ""), "5875680182"); // picker not read yet: the bank's +1
  assert.equal(national("587-568-0182", "+1"), "587-568-0182");
  assert.equal(national("+44 20 7946 0000", "+1"), "+44 20 7946 0000");
});
