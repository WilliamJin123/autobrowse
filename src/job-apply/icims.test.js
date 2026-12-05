// Ported from careers test/icims.test.mjs (2026-12-05).
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  CLOSED,
  CONSENT,
  decodeEntities,
  digitsByError,
  digitsOnly,
  eeoField,
  employerFromResume,
  finalButton,
  jobUrl,
  labelKey,
  loginPage,
  mayClickSend,
  phoneDigits,
  pickAddress,
  pickScopes,
  requiredByError,
  resumeBox,
  resumeFills,
  resumeJobs,
  SOURCE_FOLLOWUP,
  sends,
  shape,
  structural,
} from "./sites/icims.js";

test("jobUrl ends at /job and drops query, login, candidate", () => {
  assert.equal(
    jobUrl("https://x.icims.com/jobs/12/a-b/job?in_iframe=1"),
    "https://x.icims.com/jobs/12/a-b/job",
  );
  assert.equal(
    jobUrl("https://x.icims.com/jobs/12/a-b/login"),
    "https://x.icims.com/jobs/12/a-b/job",
  );
  assert.equal(jobUrl("https://x.icims.com/jobs/12/a-b"), "https://x.icims.com/jobs/12/a-b/job");
});

test("phoneDigits keeps the last 10 digits", () => {
  assert.equal(phoneDigits("+1 (226) 555-0142"), "2265550142");
});

test("shape: phone, city, gpa, number", () => {
  assert.equal(shape({ label: "Mobile phone" }, "+1 226 555 0142"), "2265550142");
  assert.equal(shape({ label: "City" }, "Kingston, ON"), "Kingston");
  assert.equal(shape({ label: "Overall Result (GPA)" }, "3.9/4.0"), "3.5");
  assert.equal(shape({ label: "Salary", type: "number" }, "$120,000 CAD"), "120000");
  assert.equal(shape({ label: "Name" }, "Ada"), "Ada");
});

test("CONSENT matches consent boxes only", () => {
  assert.ok(CONSENT.test("I agree to the Privacy Policy"));
  assert.ok(CONSENT.test("I acknowledge"));
  assert.ok(!CONSENT.test("Subscribe to job alerts"));
});
test("Rivian 2026-12-02: a bare Submit with no step text is final", () => {
  assert.ok(finalButton("Submit", null));
  assert.ok(finalButton("Submit", true));
  assert.ok(!finalButton("Submit", false));
  assert.ok(finalButton("Submit Application", false));
  assert.ok(!finalButton("Submit Profile", null));
});
test("a dry run never clicks a button that may send", () => {
  for (const t of ["Submit", "Finish", "Apply", "Complete Application", "Send"])
    assert.ok(sends(t), t);
  for (const t of ["Next", "Continue", "Submit Profile", "Update Profile", "Save & Return"])
    assert.ok(!sends(t), t);
});
test("Rivian 2026-12-02: a Next past the profile may send; profile and sign-in clicks do not", () => {
  for (const t of ["Next", "Continue", "Review", "Submit"]) assert.ok(mayClickSend(t), t);
  for (const t of ["Update Profile", "Submit Profile", "Log In", "Finish Later"])
    assert.ok(!mayClickSend(t), t);
});
test("pickScopes: in_iframe wins; main page kept beside nested frames; widgets dropped", () => {
  const f = (url) => ({ url: () => url }),
    main = f("https://x.icims.com/jobs/1/a/candidate");
  const chat = f("https://assets.textrecruit.com/jc2/prd/index.html"),
    cap = f("https://newassets.hcaptcha.com/x"),
    ifr = f("https://x.icims.com/jobs/1/a/job?in_iframe=1");
  assert.deepEqual(pickScopes([main, cap, chat], main), [main]);
  assert.deepEqual(pickScopes([main, cap, ifr], main), [ifr]);
  assert.deepEqual(pickScopes([main], main), [main]);
  const form = {
      url: () => "https://x.icims.com/forms?module=Forms&action=showForm",
      parentFrame: () => ifr,
    },
    ad = { url: () => "https://ads.example.com/x", parentFrame: () => main };
  assert.deepEqual(pickScopes([main, ifr, form, ad], main), [ifr, form]);
});
test("pickAddress takes the city hit, never Enter Manually", () => {
  const o = [
    "— Enter Manually —",
    "1 A St, Orange, NSW, Australia",
    "1 A St, Kingston, ON, Canada",
  ];
  assert.equal(pickAddress(o, "Kingston", "Ontario"), "1 A St, Kingston, ON, Canada");
  assert.equal(pickAddress(o, "", ""), "1 A St, Orange, NSW, Australia");
  assert.equal(pickAddress(["— Enter Manually —"], "W", "O"), null);
});
test("loginPage: /login, a password box or the email form", () => {
  assert.ok(loginPage("https://x.icims.com/jobs/1/a/login", 0, 0));
  assert.ok(loginPage("https://x.icims.com/jobs/1/a/login?x=1", 0, 0));
  assert.ok(loginPage("https://x.icims.com/jobs/1/a/candidate", 1, 0));
  assert.ok(loginPage("https://x.icims.com/jobs/1/a/candidate", 0, 1));
  assert.ok(!loginPage("https://x.icims.com/jobs/1/a/candidate", 0, 0));
});
test("structural: School takes (Not Listed), Degree Completed takes In Progress", () => {
  const sel = (label, options) => ({ kind: "select", label, options });
  assert.equal(structural(sel("School", ["A (USA)", "(Not Listed)"])), "(Not Listed)");
  assert.equal(structural(sel("Degree Completed?", ["YES", "NO", "In Progress"])), "In Progress");
  assert.equal(structural(sel("Degree", ["Bachelors"])), null);
  assert.equal(structural({ kind: "text", label: "School", options: [] }), null);
});
test("CLOSED sees the portal's job-not-found page", () => {
  assert.ok(
    CLOSED.test(
      "Error: The requested job could not be found. The job that you were looking for either does not exist or is no longer open.",
    ),
  );
  assert.ok(CLOSED.test("This job is no longer available"));
  assert.ok(!CLOSED.test("Apply for this job online"));
});

test("JHU APL 12-02: an ajax li title keeps its entity; the select shows the character", () => {
  assert.equal(decodeEntities("Bachelor&#039;s"), "Bachelor's");
  assert.equal(decodeEntities("R&amp;D &quot;x&quot; &#x27;y&#x27;"), `R&D "x" 'y'`);
});
test("EEO by options: unlabeled id values get words and a label the bank knows", () => {
  const v = eeoField({
    kind: "radio",
    label: "",
    options: ["ProtectedVeteran", "NotProtectedVeteran", "optout"],
  });
  assert.deepEqual(
    [v.label, v.options],
    ["Veteran status", ["Protected Veteran", "Not Protected Veteran", "Opt out"]],
  );
  assert.equal(
    eeoField({
      kind: "radio",
      label: "",
      options: ["Female", "Male", "NonBinary", "NotToSelfIdentify"],
    }).label,
    "Gender",
  );
  assert.equal(
    eeoField({
      kind: "radio",
      label: "",
      options: ["White", "Hispanic", "MENA", "Black", "AmericanIndian", "Asian"],
    }).label,
    "Race/Ethnicity",
  );
  assert.equal(
    eeoField({
      kind: "radio",
      label: "Lists",
      options: ["I AM NOT A PROTECTED VETERAN", "I DON'T WISH TO ANSWER"],
    }).label,
    "Veteran status",
  );
  // a labeled group and plain options stay as they are
  const y = { kind: "radio", label: "Are you 18?", options: ["Yes", "No"] };
  assert.deepEqual(eeoField(y), y);
  assert.ok(CONSENT.test("Signature1 1"));
});
test("the portal's error names required and digits-only boxes", () => {
  const e = [
    "Error: Invalid Data Error. Please check all information before trying again. I’d like to receive Peraton Careers updates via text message.: required. Active Security Clearance: required.",
  ];
  assert.deepEqual(
    [...requiredByError(e)],
    ["i’d like to receive peraton careers updates via text message", "active security clearance"],
  );
  assert.ok(requiredByError(e).has(labelKey("Active Security Clearance*")));
  const d = [
    "Error: Invalid Data Error. Please check all information before trying again. What is your desired salary?: Please enter a number using only the digits 0 to 9 with a value between 8 and 999999.",
  ];
  assert.ok(digitsByError(d).has(labelKey("What is your desired salary?*")));
});
test("digits-only salary: the answer's digits, else the bank's pay answer's", () => {
  assert.equal(digitsOnly("$120,000 per year"), "120000");
  assert.equal(digitsOnly("Flexible; open to the standard range", "180000"), "180000");
  assert.equal(digitsOnly("Flexible", ""), "");
});
test("résumé parse: the employer is a résumé company, never made up", () => {
  const txt = [
    " University of Kingston | Bachelor of Software Engineering     Kingston, ON | Sep 2024 – Apr 2028",
    "",
    "Experience",
    " Software Engineer | Food For Good                      Toronto, ON | Sep 2026 – Present",
    " – Designed a volunteer scheduler using React, TypeScript and Node.js",
    " AI Engineer | Correctional Service of Canada          Ottawa, ON (Remote) | Jan 2026 – May 2026",
    " – Built a policy chatbot using Azure OpenAI and AI Search, letting 17,000 staff",
    " Blockchain Developer | Solana Swift SDK (Solana Foundation Grant)            Oct 2025 – Dec 2025",
    " – Built Solana’s first official native Swift SDK on a $40K grant",
    " Software Engineer | UAlberta Energy Mechatronics Lab   Edmonton, AB | Jul 2025 – Sep 2025",
    " – Automated citation tracking for 7,000 papers using a Python Selenium scraper",
    "",
    "Projects",
    " autobrowse | GitHub · npm      Sep 2026 – Present",
  ].join("\n");
  const jobs = resumeJobs(txt);
  assert.deepEqual(
    jobs.map((j) => j.company),
    [
      "Food For Good",
      "Correctional Service of Canada",
      "Solana Swift SDK",
      "UAlberta Energy Mechatronics Lab",
    ],
  );
  // PPL, Bank of China: the company at the description's head
  assert.equal(
    employerFromResume(jobs, {
      desc: "Correctional Service of Canada Ottawa, ON (Remote) - Built a policy chatbot",
      title: "AI Engineer",
    }),
    "Correctional Service of Canada",
  );
  // a bullet quoted, no company: the bullet's job
  assert.equal(
    employerFromResume(jobs, {
      desc: "Designed a volunteer scheduler using React, TypeScript and Node.js ------",
      title: "Software Engineer",
    }),
    "Food For Good",
  );
  // two "Software Engineer" jobs and nothing in the text: unsure
  assert.equal(employerFromResume(jobs, { desc: "", title: "Software Engineer" }), null);
  assert.equal(
    employerFromResume(jobs, { desc: "Some other work", title: "Blockchain Developer" }),
    "Solana Swift SDK",
  );
  assert.equal(employerFromResume(jobs, { desc: "Ran a bakery", title: "Baker" }), null);
});
test("résumé fills: education dates, a blank work entry (Garmin), a parsed entry's blank employer (JHU)", () => {
  const txt = [
    "Education",
    " University of Kingston | Bachelor of Software Engineering     Kingston, ON | Sep 2024 – Apr 2028",
    "",
    "Experience",
    " Software Engineer | Food For Good                      Toronto, ON | Sep 2026 – Present",
    " – Designed a volunteer scheduler using React, TypeScript and Node.js",
    " AI Engineer | Correctional Service of Canada          Ottawa, ON (Remote) | Jan 2026 – May 2026",
    " – Built a policy chatbot using Azure OpenAI and AI Search",
  ].join("\n");
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    DAY = Array.from({ length: 31 }, (_, i) => String(i + 1));
  const F = (name, label, kind = "text", value = "", options = []) => ({
    name,
    label,
    kind,
    value,
    options,
  });
  const dates = (p) => [
    F(`${p}_Month`, "Month", "select", "", MON),
    F(`${p}_Date`, "Day", "select", "", DAY),
    F(`${p}_Year`, "Year"),
  ];
  // JHU: start blank, graduation held
  const edu = [
    ...dates("-1_CandProfileFields.EducationStartDate"),
    F("-1_CandProfileFields.GraduationDate_Month", "Month", "select", "Apr", MON),
  ];
  assert.deepEqual(
    [...resumeFills(edu, txt)],
    [
      ["-1_CandProfileFields.EducationStartDate_Month", "Sep"],
      ["-1_CandProfileFields.EducationStartDate_Date", "1"],
      ["-1_CandProfileFields.EducationStartDate_Year", "2024"],
    ],
  );
  // Garmin: one blank entry is the latest job, current: no end date, reason N/A
  const P = "-1_PersonProfileFields.";
  const garmin = [
    F(`${P}rcf3212`, "Employer"),
    F(`${P}rcf3216`, "City"),
    F(`${P}rcf3213`, "Title"),
    ...dates(`${P}rcf3214`),
    ...dates(`${P}rcf3215`),
    F(`${P}rcf3268`, "Reason for Leaving (if currently employed, enter N/A)", "textarea"),
  ];
  assert.deepEqual(Object.fromEntries(resumeFills(garmin, txt)), {
    [`${P}rcf3212`]: "Food For Good",
    [`${P}rcf3216`]: "Toronto",
    [`${P}rcf3213`]: "Software Engineer",
    [`${P}rcf3214_Month`]: "Sep",
    [`${P}rcf3214_Date`]: "1",
    [`${P}rcf3214_Year`]: "2026",
    [`${P}rcf3268`]: "N/A",
  });
  // JHU: the parse put the company in the description; a past job: not current, reason from profile.leave_reason (Medpace 12-03)
  const Q = "-4222666_PersonProfileFields.";
  const jhu = [
    F(`${Q}rcf3213`, "Title", "text", "AI Engineer"),
    F(`${Q}rcf3212`, "Employer name"),
    F(
      `${Q}rcf3219`,
      "Description of work",
      "textarea",
      "Correctional Service of Canada Ottawa, ON (Remote) - Built a policy chatbot",
    ),
    F(`${Q}rcf3268`, "Reason for leaving", "textarea"),
    F(`${Q}rcf3269`, "Is this your current job?", "select", "", ["Yes", "No"]),
    ...[...dates(`${Q}rcf3214`), ...dates(`${Q}rcf3215`)].map((f) => ({ ...f, value: "x" })),
  ];
  assert.deepEqual(Object.fromEntries(resumeFills(jhu, txt, "Co-op term ended")), {
    [`${Q}rcf3212`]: "Correctional Service of Canada",
    [`${Q}rcf3268`]: "Co-op term ended",
    [`${Q}rcf3269`]: "No",
  });
  // Bank of China: a saved entry (no minus), the profile city over the résumé's
  const B = "1013006_PersonProfileFields.";
  assert.deepEqual(
    Object.fromEntries(
      resumeFills(
        [
          F(`${B}rcf3212`, "Employer"),
          F(`${B}rcf3216`, "City", "text", "Kingston"),
          F(`${B}rcf3217`, "State", "select", "Ontario", ["Ontario"]),
          F(`${B}rcf3213`, "Title", "text", "AI Engineer"),
          F(
            `${B}rcf3219`,
            "Description",
            "textarea",
            "Correctional Service of Canada Ottawa, ON (Remote) - Built",
          ),
          ...dates(`${B}rcf3214`).map((f) => ({ ...f, value: "x" })),
          ...dates(`${B}rcf3215`).map((f) => ({ ...f, value: "x" })),
        ],
        txt,
      ),
    ),
    { [`${B}rcf3212`]: "Correctional Service of Canada", [`${B}rcf3216`]: "Ottawa" },
  );
  assert.ok(
    resumeBox(`${B}rcf3212`) &&
      resumeBox("-4222666_PersonProfileFields.rcf3212") &&
      resumeBox("-1_PersonProfileFields.rcf3214_Month"),
  );
  assert.ok(
    !resumeBox("-1_PersonProfileFields.PhoneNumber") &&
      !resumeBox("56032_PersonProfileFields.PhoneType") &&
      !resumeBox("-1_CandProfileFields.EducationStartDate_Month"),
  );
  // a References block (Company, Title, no dates): no job put in it
  const R = "-1_PersonProfileFields.";
  assert.equal(
    resumeFills(
      [F(`${R}rcf4001`, "Company"), F(`${R}rcf4002`, "Title"), F(`${R}rcf4003`, "Phone")],
      txt,
    ).size,
    0,
  );
  // a saved State with no résumé option: kept, no stop
  assert.equal(
    resumeFills(
      [
        F(`${B}rcf3212`, "Employer", "text", "Correctional Service of Canada"),
        F(`${B}rcf3217`, "State", "select", "Alberta", ["Alberta"]),
        ...dates(`${B}rcf3214`),
        ...dates(`${B}rcf3215`),
      ],
      txt,
    ).has(`${B}rcf3217`),
    false,
  );
  // Haskell: no dates, the title names the job; "Are you still employed by"
  const H = "-46524_PersonProfileFields.";
  assert.deepEqual(
    Object.fromEntries(
      resumeFills(
        [
          F(`${H}rcf3212`, "Most Recent Employer"),
          F(`${H}rcf3213`, "Title", "text", "AI Engineer"),
          F(`${H}rcf3269`, "Are you still employed by this employer?", "select", "", ["Yes", "No"]),
        ],
        txt,
      ),
    ),
    { [`${H}rcf3212`]: "Correctional Service of Canada", [`${H}rcf3269`]: "No" },
  );
  // an employer no résumé job matches: nothing
  assert.equal(
    resumeFills([F(`${Q}rcf3212`, "Employer name", "text", "Acme"), F(`${Q}rcf3213`, "Title")], txt)
      .size,
    0,
  );
});
test("Keysight: the source list's follow-up box", () => {
  assert.ok(SOURCE_FOLLOWUP.test("If applicable, please provide info."));
  assert.ok(SOURCE_FOLLOWUP.test("Please specify"));
  assert.ok(!SOURCE_FOLLOWUP.test("If yes, please explain"));
});

test("a packet form's signature date parts take today", () => {
  const now = new Date(2026, 11, 4),
    M = [
      "Month",
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ],
    D = ["Day", ...Array.from({ length: 31 }, (_, i) => String(i + 1))];
  assert.equal(
    structural({ kind: "select", name: "icims_f_Date_Month", label: "Month", options: M }, now),
    "Dec",
  );
  assert.equal(
    structural({ kind: "select", name: "icims_f_Date_Date", label: "Day", options: D }, now),
    "4",
  );
  assert.equal(
    structural({ kind: "text", name: "icims_f_Date_Year", label: "Year", options: [] }, now),
    "2026",
  );
  assert.equal(
    structural(
      {
        kind: "select",
        name: "528012_CandProfileFields.GraduationDate_Month",
        label: "Month",
        options: M,
      },
      now,
    ),
    null,
  );
});

test("a follow-up whose only option is N/A takes it", () => {
  assert.equal(
    structural({
      kind: "select",
      name: "rcf1",
      label: "If yes, please indicate the company for which you worked. If no, please select N/A.",
      options: ["N/A"],
    }),
    "N/A",
  );
  assert.equal(
    structural({
      kind: "select",
      name: "rcf1",
      label: "If yes, please indicate the company for which you worked. If no, please select N/A.",
      options: ["N/A", "Peraton"],
    }),
    null,
  );
});
