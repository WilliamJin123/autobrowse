// Ported from careers test/match.test.mjs (2026-12-05).
import assert from "node:assert/strict";
import { test } from "vitest";
import { claims, match, resolve } from "./answers.js";

const rule = (re, answer, approved = "yes") => ({ re: new RegExp(re, "i"), answer, approved });
const bank = [
  rule("12-month|duration", "Yes"),
  rule("sponsor", "Yes"),
  rule("authorized", "Yes"),
  rule("citizen|foreign", "No"),
];
const f = (label) => ({ label, required: true, options: ["Yes", "No"] });

test("a status question never takes Yes", () => {
  const { filled, open } = match(
    [f("Are you a U.S. person? ... during the 12-month period")],
    bank,
    "US",
  );
  assert.equal(filled.length, 0);
  assert.equal(open.length, 1);
});
test("a status question takes No", () =>
  assert.equal(match([f("Are you a U.S. citizen?")], bank, "US").filled[0].answer, "No"));
test("KBR 2026-10-23: authorized as a citizen or PR never takes Yes", () =>
  assert.equal(
    match(
      [
        f(
          "Are you currently lawfully authorized to work in the U.S., as a (i) U.S. citizen or national; or (ii) permanent resident?",
        ),
      ],
      bank,
      "US",
    ).filled.length,
    0,
  ));
test("sponsorship that mentions citizens keeps Yes", () =>
  assert.equal(
    match(
      [
        f(
          "Will you require sponsorship? If you possess U.S. Citizenship or a green card, answer No.",
        ),
      ],
      bank,
      "US",
    ).filled[0].answer,
    "Yes",
  ));
test("foreign person never takes No", () =>
  assert.equal(match([f("Are you a foreign person?")], bank, "US").filled.length, 0));
test("foreign person takes Yes", () =>
  assert.equal(
    match([f("Are you a foreign person?")], [rule("foreign", "Yes")], "US").filled[0].answer,
    "Yes",
  ));
test("Canadian citizen or PR takes Yes", () =>
  assert.equal(
    match(
      [f("Are you a Canadian citizen or permanent resident?")],
      [rule("canadian citizen", "Yes")],
      "US",
    ).filled[0].answer,
    "Yes",
  ));
test("U.S. or Canadian citizen/PR never takes Yes", () =>
  assert.equal(
    match(
      [f("Are you a US or Canadian citizen or permanent resident?")],
      [rule("canadian citizen", "Yes")],
      "US",
    ).filled.length,
    0,
  ));
test("a status question in other words never takes Yes", () => {
  for (const q of [
    "Are you a citizen of the United States?",
    "Are you a United States citizen?",
    "Are you a citizen or national of the U.S.?",
    "Do you hold United States citizenship?",
  ]) {
    assert.equal(claims(q, "Yes"), true, q);
    assert.equal(claims(q, "No"), false, q);
  }
  assert.equal(claims("Which applies to you?", "A citizen of the United States"), true);
  assert.equal(claims("Which applies to you?", "Not a citizen of the United States"), false);
  assert.equal(claims("Are you a non-United States citizen?", "Yes"), false);
  assert.equal(claims("Are you authorized to work in the United States?", "Yes"), false);
});
test("status list takes the non-citizen option", () => {
  const field = {
    label: "Which describes your U.S. citizenship status?",
    required: true,
    options: ["U.S. Citizen", "Lawful Permanent Resident", "Non-U.S. citizen requiring a visa"],
  };
  assert.equal(
    match([field], [rule("citizenship", "/non-u\\.?s|visa/")], "US").filled[0].answer,
    "Non-U.S. citizen requiring a visa",
  );
  assert.equal(match([field], [rule("citizenship", "/citizen/")], "US").filled.length, 0);
});
test("Rivian 2026-12-01: 3-way work auth takes the No option, never the citizen one", () => {
  const field = {
    label: "Are you currently authorized to work in the United States?",
    required: true,
    options: [
      "Yes, I have US work authorization as a US Citizen or US Permanent Resident/Green Card Holder",
      "Yes, I have US work authorization via a non-immigrant visa (H-1B, TN, etc.)",
      "No, I am not currently authorized to work in the United States",
    ],
  };
  const r = match(
    [field],
    [
      rule("^(?!.*sponsor).*u\\.?s\\.? citizen.{0,160}permanent resident", "", "no"),
      rule("authorized to work", "Yes", "seed"),
    ],
    "US",
  );
  assert.equal(
    r.filled[0].answer,
    "No, I am not currently authorized to work in the United States",
  );
});
test("a citizen pick falls back to the sponsorship option first", () => {
  const field = {
    label: "Are you legally authorized to work in the United States?",
    required: true,
    options: [
      "Yes, I am a U.S. citizen or permanent resident",
      "Yes, but I will require visa sponsorship",
      "No",
    ],
  };
  assert.equal(
    match([field], [rule("authorized", "Yes", "seed")], "US").filled[0].answer,
    "Yes, but I will require visa sponsorship",
  );
});
test("other questions are unchanged", () =>
  assert.equal(match([f("Are you authorized to work?")], bank, "US").filled[0].answer, "Yes"));

test("an option-level ask-the-person rule does not block an approved rule; a bare Salary option is no pay question", () => {
  const b = [
    rule("^(?!.*hourly or salary)(?!(salary|hourly)$).*(salary|compensation)", "", "no"),
    rule("hourly or salary", "Hourly"),
    rule("^(?!.*(iran|cuba)).*(u\\.?s\\.? citizen)", "", "no"),
    rule(
      "authorized to work in the united states",
      "Yes, I am authorized to work in the U.S. but will require sponsorship",
    ),
  ];
  assert.equal(
    match(
      [
        {
          label: "Do you desire an hourly or salary position?",
          required: true,
          options: ["Hourly", "Salary"],
        },
      ],
      b,
      "US",
    ).filled[0]?.answer,
    "Hourly",
  );
  const opts = [
    "Yes, I am authorized to work in the U.S. without requiring employer sponsorship. (Examples: U.S. Citizen, U.S. Permanent Resident)",
    "Yes, I am authorized to work in the U.S. but will require sponsorship",
    "No",
  ];
  assert.equal(
    match(
      [
        {
          label: "Are you legally authorized to work in the United States?",
          required: true,
          options: opts,
        },
      ],
      b,
      "US",
    ).filled[0]?.answer,
    opts[1],
  );
});

test('Workday ethnicity: "(Not Hispanic or Latino)" is not a negated option', () => {
  const b = [rule("race|ethnic", "/^east asian/ | East Asian | /^asian/ | Asian")];
  const opts = [
    "American Indian or Alaska Native (Not Hispanic or Latino) (United States of America)",
    "Asian (Not Hispanic or Latino) (United States of America)",
    "Hispanic or Latino (United States of America)",
  ];
  assert.equal(
    match(
      [
        {
          label:
            "Please select the ethnicity that most accurately describes how you self-identify:",
          required: true,
          options: opts,
        },
      ],
      b,
      "US",
    ).filled[0]?.answer,
    opts[1],
  );
});

test("ALL:/re/ ticks every matching option", () => {
  const b = [
    rule(
      "programming languages",
      "ALL:/^(javascript|typescript|python|java|c\\+\\+|rust|html|css)$/",
    ),
  ];
  const opts = [
    "JavaScript",
    "TypeScript",
    "Python",
    "Java",
    "C++",
    "Go",
    "Rust",
    "HTML",
    "CSS",
    "None of the Above",
  ];
  assert.equal(
    match(
      [
        {
          label: "Which programming languages do you have experience using?",
          required: true,
          kind: "checkboxes",
          options: opts,
        },
      ],
      b,
      "US",
    ).filled[0]?.answer,
    "JavaScript; TypeScript; Python; Java; C++; Rust; HTML; CSS",
  );
});

test("ALL3:/a|b/ caps the picks, ranked by alternative order", () => {
  const b = [
    rule(
      "areas of interest",
      "ALL3:/deep learning|machine learning|generative|agent|llm|\\bai\\b/",
    ),
  ];
  const opts = [
    "AI Infrastructure",
    "Applied Research",
    "Deep Learning",
    "Generative AI",
    "Machine Learning",
    "Robotics",
  ];
  assert.equal(
    match(
      [
        {
          label: "What are your areas of interest? Select 1-3 areas",
          required: true,
          kind: "checkboxes",
          options: opts,
        },
      ],
      b,
      "US",
    ).filled[0]?.answer,
    "Deep Learning; Generative AI; Machine Learning",
  );
});

test("option fit: an option inside the answer is a last resort; ours or no region first", () => {
  assert.equal(
    resolve("Bachelor's Degree | /^bachelor/", ["High School", "Degree", "Bachelors"], "Canada"),
    "Bachelors",
  );
  assert.equal(
    resolve("Bachelor's Degree | /^bachelor/", ["High School", "Degree", "Diploma"], "Canada"),
    "Degree",
  );
  assert.equal(
    resolve(
      "LinkedIn | Job Board",
      ["Job Boards – Israel", "LinkedIn – Israel", "LinkedIn – US", "Other"],
      "Canada",
    ),
    "LinkedIn – US",
  );
});

test("lone required 'I Accept.' box is ticked; a no rule still blocks", () => {
  const f = {
    label: "Individuals seeking employment at VIAVI are considered without regard to race",
    kind: "checkbox",
    options: ["I Accept."],
    required: true,
  };
  assert.equal(
    match([f], [rule("race|ethnic", "/^east asian/ | East Asian")], "US").filled[0]?.answer,
    "I Accept.",
  );
  assert.equal(match([f], [{ ...rule("viavi", ""), approved: "no" }], "US").filled.length, 0);
  assert.equal(
    match([{ ...f, options: ["I certify I am a U.S. citizen"] }], [], "US").filled.length,
    0,
  );
});
test("DoorDash 2026-12-02: East Asian is not inside Southeast Asian", () => {
  const os = ["Southeast Asian", "Korean", "Japanese", "Chinese", "Decline to self-identify"];
  assert.notEqual(resolve("East Asian", os), "Southeast Asian");
  assert.equal(resolve("East Asian", ["Southeast Asian", "East Asian"]), "East Asian");
  assert.equal(resolve("East Asian", ["Asian (East Asian)", "South Asian"]), "Asian (East Asian)");
  assert.equal(
    resolve("Bachelors Degree", ["Bachelor's Degree in progress", "Master's"]),
    "Bachelor's Degree in progress",
  );
});
test("REQ: fills a required field and leaves an optional one blank (GPA, 12-03)", () => {
  const b = [rule("gpa", "REQ:3.3")];
  const req = match([{ label: "GPA", required: true }], b, "US"),
    opt = match([{ label: "GPA", required: false }], b, "US");
  assert.equal(req.filled[0].answer, "3.3");
  assert.equal(opt.filled.length, 0);
  assert.equal(opt.open.length, 0);
});
