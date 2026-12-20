// Synthetic hub feeds (public repo: no real postings). One builder per state row of the hub's state table.
const CO = [
  "Northwind Labs",
  "Fabrikam Robotics",
  "Contoso Capital",
  "Tailspin Systems",
  "Litware Health",
  "Proseware",
  "Adatum Energy",
  "Wingtip Games",
  "Lucerne Bank",
  "Margie Freight",
];
const ROLE = [
  "Software Engineering Intern, Summer 2027",
  "Data Science Co-op (Winter 2027)",
  "Platform Engineer Intern",
  "Quant Research Internship",
  "Embedded Firmware Intern",
];
// a place list (several cities: the first shows, "+N" the rest) and pay as the producer words it; none: not listed
const PLACES = [
  ["Toronto, ON"],
  ["Remote"],
  ["Austin, TX", "Seattle, WA", "New York, NY"],
  ["San Francisco, CA"],
  ["Waterloo, ON"],
  ["Charlotte, NC", "Dallas, TX"],
  ["Chicago, IL"],
];
const PAY = [
  "$45–55/hr",
  null,
  "$33/hr CAD",
  "$120k–150k/yr",
  "$28.50/hr",
  null,
  "$52/hr",
  "$8,400/mo",
];
const SITES = ["Workday", "Greenhouse", "Lever", "iCIMS", "Ashby", "Oracle"];
const TINT = ["#2f6fde", "#1f9d55", "#7a3fd0", "#c2410c", "#0e7490", "#b91c1c"];
const svg = (body) =>
  `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`).toString("base64")}`;
// a company's logo by its domain (careers jobs/logos.mjs: item.icon = domain); Proseware and Margie Freight have none
const DOMAIN = CO.map((c) => `${c.split(" ")[0].toLowerCase()}.example`);
const NO_LOGO = new Set([5, 9]);
const LOGO = [
  "#111",
  "#e11d48",
  "#0f766e",
  "#1d4ed8",
  "#16a34a",
  "",
  "#ea580c",
  "#7c3aed",
  "#0369a1",
  "",
];
const ICONS = {
  ...Object.fromEntries(
    SITES.map((s, i) => [s, svg(`<rect width="16" height="16" rx="4" fill="${TINT[i]}"/>`)]),
  ),
  ...Object.fromEntries(
    DOMAIN.flatMap((d, i) =>
      NO_LOGO.has(i)
        ? []
        : [
            [
              d,
              svg(
                `<rect width="16" height="16" rx="3" fill="${LOGO[i]}"/><circle cx="8" cy="8" r="${3 + (i % 3)}" fill="#fff"/>`,
              ),
            ],
          ],
    ),
  ),
};
const LONG =
  "Senior Staff Principal Distinguished Software Engineering Internship Program, Infrastructure Reliability and Developer Productivity (Hybrid, 4 days in office), Summer 2027";
// a 150-character hold (ST-27: holds wrap, never cut)
const LONG_HOLD =
  "Waiting for answers: Please describe any export-controlled technology you have handled and list every country of citizenship you have held since birth";
const iso = (minAgo = 0) => new Date(Date.now() - minAgo * 60_000).toISOString();

function job(i, o = {}) {
  const site = SITES[i % SITES.length];
  const hold =
    site === "Oracle"
      ? { why: "Waiting: no live apply flow for this site" }
      : i % 11 === 3
        ? {
            why: `Waiting for answers: ${i === 14 ? "Are you legally authorized to work in the United States?" : "Minimum base pay expectation"}`,
            you: true,
          }
        : null;
  // answers in place (careers 12-05): each held row carries its question
  // the answer kinds (careers askKind 12-05), one per held row in turn: text with the field's hint, multi, file, a follow-up
  const KINDS = [
    {
      q: "Minimum base pay expectation",
      n: 4,
      kind: "text",
      hint: "Please note if annual salary or hourly",
    },
    {
      q: "What are you most interested in focusing on? (check your top 3)",
      n: 2,
      kind: "multi",
      max: 3,
      options: [
        "Backend Engineering",
        "Data Science",
        "Machine Learning Engineering",
        "Mobile Engineering",
        "Security Engineering",
      ],
    },
    { q: "Upload your cover letter for the hiring manager to read", n: 3, kind: "file" },
    { q: "If other, please specify", n: 3, kind: "text", follow: true },
  ];
  const ask =
    i !== 14
      ? { ask: KINDS[[0, 0, 1, 2, 3][Math.floor(i / 11) % 5]] }
      : i === 14
        ? {
            ask: {
              q: "Are you legally authorized to work in the United States?",
              n: 1,
              kind: "select",
              options: ["Yes", "No"],
            },
          }
        : {};
  return {
    id: `job:${i}`,
    title: CO[i % CO.length],
    sub: ROLE[i % ROLE.length],
    state: hold ? "held" : "queued",
    hold,
    tier: i % 7 === 0 ? "A" : i % 5 === 0 ? "C" : "B",
    loc: PLACES[i % PLACES.length],
    ...(PAY[i % PAY.length] ? { pay: PAY[i % PAY.length] } : {}),
    site,
    ...(NO_LOGO.has(i % CO.length) ? {} : { icon: DOMAIN[i % CO.length] }),
    url: `https://example.com/jobs/${i}`,
    ...(hold?.you ? ask : {}),
    // when it joined the queue (optional: some rows have none)
    ...(i % 9 === 5 ? {} : { added: iso(20 + ((i * 397) % 4300)) }),
    ...o,
  };
}
// the answers feed (wren designs/2026-12-04-feed-replies.md): one item per open question, with its full options
const QUESTIONS = [
  [
    "Graduation Year",
    "select",
    ["2025", "2026", "2027", "2028", "2029", "2030", "2031", "2032", "2033", "Other"],
    14,
  ],
  [
    "Are you willing to relocate for this internship?",
    "select",
    ["Yes", "No", "Open to discussion"],
    9,
  ],
  ["Minimum base pay expectation (USD per month)", "text", null, 6],
  [
    "How did you hear about this position?",
    "select",
    [
      "Career fair",
      "Company website",
      "Employee referral",
      "Job board",
      "LinkedIn",
      "Professor",
      "Social media",
      "University career centre",
      "Other",
    ],
    3,
  ],
  ["Context", "text", null, 1],
];
const LONG_OPT =
  "I have held a security clearance in the past but it has lapsed, and I am willing to apply for a new one if the role requires it";
const EDGES = [
  [
    "Which clearance applies to you?",
    "select",
    ["None", LONG_OPT, "Active Secret", "Active Top Secret"],
    4,
  ],
  [
    "Which state or province do you live in?",
    "select",
    Array.from({ length: 18 }, (_, i) => `Region ${String.fromCharCode(65 + i)}`),
    7,
  ],
  ["Preferred start month", "select", [], 2],
];
const answers = (n, qs = QUESTIONS) => ({
  v: 1,
  source: "careers-answers",
  topic: "careers",
  label: "Careers answers",
  icon: "ask",
  updatedAt: iso(),
  everySec: 60,
  ordered: false,
  unit: ["question", "questions"],
  labels: { title: "Question", sub: "Postings", url: "first posting" },
  status: {
    state: n ? "attention" : "read",
    why: n ? "Each answer applies to every posting that asks it." : "No open questions",
  },
  items: qs.slice(0, n).map(([title, kind, options, k], i) => ({
    id: `ask:${i}`,
    title,
    sub: `${k} posting${k === 1 ? "" : "s"}: ${CO.slice(0, Math.min(k, 3)).join(", ")}${k > 3 ? `, ${k - 3} more` : ""}`,
    url: `https://example.com/jobs/ask-${i}`,
    ask: options?.length ? { kind, options } : { kind },
  })),
});
// a done job (feed `done`, wren designs/2026-12-02-queue-feed.md §8): newest first, minutes apart
const VIA = ["flow", "flow", "flow", "headed", "mail", "agent"];
const ANS = [
  ["Are you legally authorized to work in the United States?", "Yes"],
  ["Will you now or in the future require sponsorship?", "Yes"],
  ["How did you hear about us?", "Job board"],
  ["Expected graduation date", "April 2028"],
  ["Preferred programming languages", "Python, TypeScript, Java"],
];
// an OA's prompt and solution, as the done log keeps them (careers queue-feed: step rows uncut)
const OA_Q =
  "Divergence Monitor: Implement PriceDivergenceMonitor class (C++20). Constructor takes threshold. RegisterPair(stockOne, stockTwo) monitors correlated pairs; UpdatePrice(stock, price) reports every registered pair whose prices now differ by more than the threshold, in registration order.";
const OA_CODE = [
  "// PriceDivergenceMonitor.h",
  "#ifndef PRICE_DIVERGENCE_MONITOR_H",
  "#define PRICE_DIVERGENCE_MONITOR_H",
  "",
  "#include <string>",
  "#include <unordered_map>",
  "#include <vector>",
  "",
  "class PriceDivergenceMonitor {",
  " public:",
  "  explicit PriceDivergenceMonitor(int threshold) : threshold_(threshold) {}",
  "  void RegisterPair(const std::string& a, const std::string& b) { pairs_.emplace_back(a, b); }",
  "  std::vector<std::pair<std::string, std::string>> UpdatePrice(const std::string& stock, int price);",
  "",
  " private:",
  "  int threshold_;",
  "  std::unordered_map<std::string, int> price_;",
  "  std::vector<std::pair<std::string, std::string>> pairs_;",
  "};",
  "",
  "#endif",
].join("\n");
const doneJob = (i, o = {}) => ({
  id: `done:${i}@${iso(60 * (7 + i * 37))}`,
  title: CO[(i + 5) % CO.length],
  sub: ROLE[(i + 2) % ROLE.length],
  at: iso(60 * (7 + i * 37)),
  via: VIA[i % VIA.length],
  site: SITES[i % SITES.length],
  url: `https://example.com/jobs/done-${i}`,
  run: `inv_${(1e6 + i * 7919).toString(36)}`,
  resume: i % 2 ? "data" : "systems",
  answers: ANS.slice(0, 2 + (i % 4)),
  ...o,
});
const careers = (items, o = {}) => ({
  v: 1,
  source: "careers",
  topic: "careers",
  label: "Careers queue",
  updatedAt: iso(),
  everySec: 60,
  status: {
    sent: items.filter((x) => !x.hold).length,
    noflow: items.filter((x) => x.site === "Oracle").length,
  },
  labels: { sent: "in line", noflow: "no live flow" },
  vias: {
    dropped: "Dropped",
    retried: "Sent back to the queue",
    flow: "Sent",
    headed: "Sent by hand",
    agent: "Sent by an agent",
    mail: "Sent, seen in mail",
    manual: "Sent by you",
  },
  unit: ["job", "jobs"],
  columns: [
    { k: "tier", l: "Grade", tones: { A: "gold", B: "silver", C: "bronze" } },
    { k: "loc", l: "Location", kind: "place" },
    { k: "pay", l: "Pay", kind: "pay" },
    { k: "site", l: "Site", kind: "site" },
  ],
  icons: ICONS,
  items,
  ...o,
});
const mail = (n) => ({
  v: 1,
  source: "careers-mail",
  topic: "careers",
  label: "Next steps",
  icon: "tray",
  updatedAt: iso(),
  everySec: 1800,
  // the application's facts on each step (careers 12-08): an OA maps to its job
  columns: careers([]).columns,
  icons: ICONS,
  unit: ["step", "steps"],
  status: {
    state: n ? "attention" : "read",
    why: n ? `Read 8:30 AM. ${n} need you` : "Read 8:30 AM. None held",
    needAssessment: n,
  },
  labels: { needAssessment: "assessments to take" },
  items: Array.from({ length: n }, (_, i) => ({
    id: `mail:${i}`,
    group: "needAssessment",
    title: CO[i],
    sub: ROLE[i % ROLE.length],
    detail: "Start the online assessment",
    due: iso(-60 * 24 * (i + 1)).slice(0, 10),
    url: `https://example.com/mail/${i}`,
    tier: "ABC"[i % 3],
    loc: PLACES[i % PLACES.length],
    ...(PAY[i % PAY.length] ? { pay: PAY[i % PAY.length] } : {}),
    site: SITES[i % SITES.length],
  })),
});
export const HOSTS = {
  running: {
    state: "running",
    why: null,
    pause: null,
    runs: { CareersApply: 3, CareersScan: 1 },
    usedMb: 4196,
    liveMb: 640,
    memMb: 4608,
    load: 12,
    loadLimit: 30,
    loadAuto: true,
    loadBand: [25, 30],
  },
  idle: {
    state: "running",
    why: null,
    pause: null,
    runs: {},
    usedMb: 0,
    memMb: 5632,
    load: 4,
    loadLimit: 30,
    loadAuto: true,
    loadBand: [25, 30],
  },
  busy: {
    state: "held",
    why: "Mac busy: load 27 (limit 25)",
    pause: null,
    runs: { CareersApply: 2 },
    usedMb: 3010,
    memMb: 4608,
    load: 27,
    loadLimit: 25,
    loadAuto: true,
    loadBand: [25, 30],
    loadWhy: "Load passed 30 twice. Limit 25 until it stays under 30 for 30 min.",
  },
  paused: {
    state: "held",
    why: "paused by you: runs finish",
    pause: "soft",
    runs: { CareersApply: 1 },
    usedMb: 1200,
    memMb: 4608,
    load: 6,
    loadLimit: 30,
    loadAuto: true,
    loadBand: [25, 30],
  },
  stopped: {
    state: "held",
    why: "paused by you: runs stopped",
    pause: "hard",
    runs: {},
    usedMb: 0,
    memMb: null,
    load: 3,
    loadLimit: 28,
    loadAuto: false,
  },
};
// break-ui catalog (canon topics/break-ui/refs/worst-case-catalog.md): load and memory far past their limits, many run kinds
HOSTS.worst = {
  state: "held",
  why: "Mac busy: load 187 (limit 30) and memory 15,872 MB of 4,608 MB",
  pause: null,
  runs: Object.fromEntries(
    [
      "CareersApply",
      "CareersScan",
      "CareersMailRead",
      "InstagramCreatePost",
      "LinkedInInboxSweepAndReplyDrafts",
      "X",
    ].map((k, i) => [k, [12, 1, 999, 3, 47, 2][i]]),
  ),
  usedMb: 15872,
  memMb: 4608,
  load: 187,
  loadLimit: 30,
  loadAuto: true,
  loadBand: [25, 30],
  loadWhy:
    "Load passed 30 forty-one times in an hour. Limit 25 until it stays under 30 for 30 min; the memory cap is also passed.",
};
const host = (h) => {
  const { state, why, ...rest } = HOSTS[h] ?? HOSTS.running;
  return {
    v: 1,
    source: "host",
    label: "Host",
    updatedAt: iso(),
    everySec: 30,
    status: { state, why },
    ...rest,
  };
};

// break-ui catalog values the other states lack: non-Latin and RTL text, emoji, a one-letter name, twin names,
// an unbreakable token, a huge pay, a 404 logo, an unknown tier, now and future times, every hold kind; first rows first (BU-4)
const WORST_ROWS = [
  {
    title: "株式会社ノースウィンド・ラボ",
    sub: "ソフトウェアエンジニア インターン（2027年夏）",
    loc: ["東京都千代田区"],
    pay: "¥3,000/時",
  },
  {
    title: "شركة نورثويند للتقنية",
    sub: "متدرب هندسة البرمجيات، صيف 2027",
    loc: ["دبي"],
    hold: { why: "Waiting for answers: هل أنت مخوّل قانونياً بالعمل؟", you: true },
    state: "held",
  },
  {
    title: "Wingtip Games 🎮🚀✨",
    sub: "Gameplay Engineer Intern 👾 (Summer 2027)",
    tier: "D",
    icon: "broken.example",
  },
  { title: "X", sub: "I", pay: "$1,250,000–2,400,000/yr" },
  {
    title: "Contoso Capital",
    sub: "Quant Research Internship",
    added: new Date(Date.now() + 3 * 864e5).toISOString(),
  },
  { title: "Contoso Capital", sub: "Quant Research Internship", added: new Date().toISOString() },
  {
    title: "Fabrikam Robotics",
    sub: "Software_Engineering_Intern_2027_Infrastructure_Reliability_Developer_Productivity_Platform",
    url: `https://example.com/jobs/${"a1b2c3d4e5".repeat(20)}`,
  },
  {
    title: "Tailspin Systems",
    sub: "Platform Engineer Intern",
    site: "Oracle",
    hold: { why: "Waiting: no live apply flow for this site" },
    state: "held",
  },
];
const worst = () => ({
  host: host("worst"),
  careers: careers(
    // acts: a long label (cut at 24), an RTL one, a third (only 2 show)
    Array.from({ length: 1000 }, (_, i) =>
      job(i, {
        ...WORST_ROWS[i],
        acts: i
          ? [{ a: "drop", l: "Drop job" }]
          : [
              { a: "drop", l: "Drop this job and every posting from the company" },
              { a: "snooze", l: "إيقاف مؤقت" },
              { a: "third", l: "Third" },
            ],
      }),
    ),
    {
      icons: { ...ICONS, "broken.example": "https://broken.example/logo-404.png" },
      done: [
        doneJob(0, {
          title: "株式会社コントソ",
          sub: "データサイエンス コープ",
          answers: [["出身地は？", "大阪 🏯"], ["هل تحتاج إلى كفالة؟", "نعم"], ...ANS],
        }),
        doneJob(1, { title: "Ⓐ", at: new Date().toISOString() }),
        ...Array.from({ length: 998 }, (_, i) => doneJob(i + 2)),
      ],
    },
  ),
  "careers-mail": {
    ...mail(3),
    items: [
      {
        id: "mail:w0",
        group: "needAssessment",
        title: "شركة كونتوسو",
        sub: "اختبار عبر الإنترنت",
        detail: "Start the online assessment 📝",
        due: iso(60 * 24 * 2).slice(0, 10),
        url: "https://example.com/mail/w0",
      },
      {
        id: "mail:w1",
        group: "needAssessment",
        title: "Lucerne Bank",
        sub: ROLE[0],
        detail: "Due today",
        due: iso(0).slice(0, 10),
        url: "https://example.com/mail/w1",
      },
      {
        id: "mail:w2",
        group: "needAssessment",
        title: "Q",
        sub: "",
        detail: "",
        url: "https://example.com/mail/w2",
      },
    ],
  },
  "careers-answers": answers(4, [
    ["日本で働く資格はありますか？", "select", ["はい", "いいえ"], 1],
    ["هل أنت مستعد للانتقال؟", "select", ["نعم", "لا", "قابل للنقاش"], 2],
    ["Favourite emoji for code review? 🧐", "select", ["👍", "🚢", "🔥🔥🔥", "🤷‍♀️"], 1200],
    ["Q", "text", null, 1],
  ]),
});

/** feeds for one state row; `h` picks the host state; `bad`: an unreadable file and a newer version; `none`: no feed files */
export function feeds(name = "typical", h = "running") {
  const base = { host: host(h) };
  switch (name) {
    case "empty":
      return {
        ...base,
        careers: careers([]),
        "careers-mail": mail(0),
        "careers-answers": answers(0),
      };
    case "one":
      return {
        ...base,
        careers: careers([job(1)]),
        "careers-mail": mail(1),
        "careers-answers": answers(1),
      };
    case "many":
      return {
        ...base,
        careers: careers(
          Array.from({ length: 600 }, (_, i) => job(i)),
          { done: Array.from({ length: 100 }, (_, i) => doneJob(i)) },
        ),
        "careers-mail": mail(40),
        "careers-answers": answers(5),
      };
    case "long":
      return {
        ...base,
        careers: careers(
          Array.from({ length: 12 }, (_, i) =>
            job(i, {
              title: `${CO[i % CO.length]} International Holdings Incorporated Worldwide`,
              sub: LONG,
              ...(i % 3 === 1 ? { hold: { why: LONG_HOLD, you: true }, state: "held" } : {}),
              ...(i % 2
                ? {
                    loc: [
                      "Llanfairpwllgwyngyll, Isle of Anglesey, Wales",
                      ...Array.from({ length: 11 }, (_, k) => `City ${k + 1}, ST`),
                    ],
                    pay: "$1,234.50–5,678.75/wk USD",
                  }
                : {}),
            }),
          ),
          {
            done: [
              doneJob(0, {
                title: "Llanfairpwllgwyngyll International Holdings Incorporated Worldwide",
                sub: LONG,
                answers: [
                  [LONG_HOLD, LONG],
                  ["Q".repeat(140), "supercalifragilisticexpialidocious".repeat(6)],
                  ...ANS,
                ],
              }),
              doneJob(1),
            ],
          },
        ),
        // an assessment done: the via and its note on one line, its code answer as a block (Wolverine 12-20)
        "careers-mail": {
          ...mail(3),
          vias: { assessment: "Assessment done" },
          done: [
            doneJob(2, {
              via: "assessment",
              detail: "Assessment completed 100/100. Waiting on review.",
              answers: [[OA_Q, OA_CODE]],
            }),
          ],
        },
        "careers-answers": answers(EDGES.length, EDGES),
      };
    case "bad":
      return {
        ...base,
        careers: { error: "Unexpected token } in JSON at position 812" },
        "careers-mail": { ...mail(2), v: 3 },
        "careers-answers": answers(3),
      };
    case "worst":
      return worst();
    case "none":
      return {};
    case "doneonly":
      return {
        ...base,
        careers: careers([], { done: Array.from({ length: 3 }, (_, i) => doneJob(i)) }),
        "careers-mail": mail(0),
        "careers-answers": answers(0),
      };
    case "partial":
      return {
        ...base,
        careers: careers(
          Array.from({ length: 12 }, (_, i) =>
            job(i, i % 2 ? { sub: "", tier: undefined, site: undefined } : { url: undefined }),
          ),
          {
            done: [
              doneJob(0, {
                sub: "",
                site: undefined,
                run: undefined,
                resume: undefined,
                answers: undefined,
                via: "manual",
              }),
              doneJob(1, { url: undefined, via: "?" }),
              { id: "bare", at: "not a date" },
            ],
          },
        ),
        "careers-mail": mail(2),
        "careers-answers": answers(2),
      };
    case "stale":
      return {
        ...base,
        careers: careers(
          Array.from({ length: 20 }, (_, i) => job(i)),
          { updatedAt: iso(60 * 5) },
        ),
        "careers-mail": { ...mail(2), updatedAt: iso(60 * 30) },
        "careers-answers": answers(3),
      };
    case "nohost":
      return {
        careers: careers(Array.from({ length: 20 }, (_, i) => job(i))),
        "careers-mail": mail(2),
        "careers-answers": answers(3),
      };
    default:
      return {
        ...base,
        careers: careers(
          Array.from({ length: 48 }, (_, i) => job(i)),
          { done: Array.from({ length: 8 }, (_, i) => doneJob(i)) },
        ),
        "careers-mail": mail(4),
        "careers-answers": answers(5),
      };
  }
}

// helper browsers (designs/2026-12-20-hub-helper-nesting.md): the harness's `rows=<key>`. A row's `url` is its live view's
// number (null: not watched), `min` its age in minutes; `end`: ids the app ends after the first paint (`gone`), `wait` ms after.
// job:0 and job:2 are typical queue items (their company and logo); a helper shares its job's ref and shows its own page's icon.
const MAIL = svg(
  `<rect width="16" height="16" rx="3" fill="#0a64d6"/><path d="M3 5h10v6H3z" fill="#fff"/><path d="M3 5l5 4 5-4" fill="none" stroke="#0a64d6"/>`,
);
const run = (id, site, ref, min, url, state, o = {}) => ({
  id,
  kind: "run",
  site,
  url,
  min,
  pausable: true,
  ...(ref ? { job: { name: "CareersAgentTask", ref } } : {}),
  state: { agent: true, ...state },
  ...o,
});
const PARENT = run("run:1", "taleo@northwind", "job:0", 6, 1, {
  title: "Contact details · Northwind Careers",
});
const OTHER = run("run:2", "greenhouse@contoso", "job:2", 3, 2, {
  flow: {
    name: "apply-greenhouse",
    label: "Apply on Greenhouse",
    type: "flow",
    step: 4,
    of: 9,
    at: "Work history",
  },
});
const OUTLOOK = run("run:3", "outlook@uw", "job:0", 1, 3, {
  title: "Reading the code",
  icon: MAIL,
});
const GMAIL = run("run:4", "gmail@main", "job:0", 0.5, 4, { title: "Waiting for the mail" });
export const HELPERS = {
  // one browser per job: exactly the rows as before
  one: { rows: [PARENT, OTHER] },
  helper: { rows: [PARENT, OUTLOOK, OTHER] },
  two: { rows: [PARENT, OUTLOOK, GMAIL, OTHER] },
  // the helper closed: the parent says "Done: outlook@uw" for 4 s
  done: { rows: [PARENT, OUTLOOK, OTHER], end: ["run:3"], wait: 300 },
  // the parent ended while its helper is live: the helper goes to the top level, "Leftover"
  orphan: { rows: [PARENT, OUTLOOK, OTHER], end: ["run:1"], wait: 3400 },
  // opened by hand: no job ref, its own top-level row
  noref: {
    rows: [
      PARENT,
      run(
        "run:5",
        "outlook@uw",
        null,
        2,
        5,
        { title: "Inbox · Outlook", icon: MAIL },
        { pausable: false },
      ),
      OTHER,
    ],
  },
  // break-ui: a long site and step, a helper that needs you, one not watched, a parent that needs you
  worst: {
    rows: [
      run(
        "run:1",
        "taleo@northwind-international-holdings",
        "job:0",
        42,
        1,
        { title: "Contact details" },
        { needs: "Pick the start date the posting asks for" },
      ),
      run("run:3", "outlook@university-of-waterloo-graduate-studies", "job:0", 9, 3, {
        title: "Reading the verification code from the newest message in the Junk Email folder",
        icon: MAIL,
      }),
      run(
        "run:4",
        "gmail@main",
        "job:0",
        4,
        4,
        { title: "Sign in" },
        { needs: "Approve the sign-in on your phone" },
      ),
      run("run:6", "メール@仕事", "job:0", 1, null, {}, { lazy: true, state: {} }),
      OTHER,
    ],
  },
};
