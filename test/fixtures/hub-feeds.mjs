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
const SITES = ["Workday", "Greenhouse", "Lever", "iCIMS", "Ashby", "Oracle"];
const LONG =
  "Senior Staff Principal Distinguished Software Engineering Internship Program, Infrastructure Reliability and Developer Productivity (Hybrid, 4 days in office), Summer 2027";
const iso = (minAgo = 0) => new Date(Date.now() - minAgo * 60_000).toISOString();

function job(i, o = {}) {
  const site = SITES[i % SITES.length];
  const hold =
    site === "Oracle"
      ? { why: "Waiting: no live apply flow for this site" }
      : i % 11 === 3
        ? { why: "Waiting for answers: Minimum base pay expectation" }
        : null;
  return {
    id: `job:${i}`,
    title: CO[i % CO.length],
    sub: ROLE[i % ROLE.length],
    state: hold ? "held" : "queued",
    hold,
    tier: i % 7 === 0 ? "A" : "B",
    site,
    url: `https://example.com/jobs/${i}`,
    ...o,
  };
}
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
  columns: [
    { k: "tier", l: "Tier", tones: { A: "gold", B: "purple" } },
    { k: "site", l: "Site", kind: "site" },
  ],
  items,
  ...o,
});
const mail = (n) => ({
  v: 1,
  source: "careers-mail",
  topic: "careers",
  label: "Careers high-prio",
  updatedAt: iso(),
  everySec: 1800,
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
  })),
});
const reviewer = (n) => ({
  v: 1,
  source: "careers-reviewer",
  topic: "careers",
  label: "Careers with reviewer",
  icon: "person",
  updatedAt: iso(),
  everySec: 1800,
  status: { state: n ? "attention" : "read", why: "An agent run stopped on these." },
  items: Array.from({ length: n }, (_, i) => ({
    id: `rev:${i}`,
    title: CO[(i + 3) % CO.length],
    sub: "Account email asks to finish the application",
    detail: "No role named in the mail",
    url: `https://example.com/rev/${i}`,
  })),
});
export const HOSTS = {
  running: {
    state: "running",
    why: null,
    pause: null,
    runs: { CareersApply: 3, CareersScan: 1 },
    usedMb: 4196,
    memMb: 4608,
    load: 12,
    loadLimit: 20,
  },
  idle: {
    state: "running",
    why: null,
    pause: null,
    runs: {},
    usedMb: 0,
    memMb: 5632,
    load: 4,
    loadLimit: 20,
  },
  busy: {
    state: "held",
    why: "Mac busy: load 27 (limit 20)",
    pause: null,
    runs: { CareersApply: 2 },
    usedMb: 3010,
    memMb: 4608,
    load: 27,
    loadLimit: 20,
  },
  paused: {
    state: "held",
    why: "paused by you: runs finish",
    pause: "soft",
    runs: { CareersApply: 1 },
    usedMb: 1200,
    memMb: 4608,
    load: 6,
    loadLimit: 20,
  },
  stopped: {
    state: "held",
    why: "paused by you: runs stopped",
    pause: "hard",
    runs: {},
    usedMb: 0,
    memMb: null,
    load: 3,
    loadLimit: 20,
  },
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

/** feeds for one state row; `h` picks the host state */
export function feeds(name = "typical", h = "running") {
  const base = { host: host(h) };
  switch (name) {
    case "empty":
      return {
        ...base,
        careers: careers([]),
        "careers-mail": mail(0),
        "careers-reviewer": reviewer(0),
      };
    case "one":
      return {
        ...base,
        careers: careers([job(1)]),
        "careers-mail": mail(1),
        "careers-reviewer": reviewer(1),
      };
    case "many":
      return {
        ...base,
        careers: careers(Array.from({ length: 600 }, (_, i) => job(i))),
        "careers-mail": mail(40),
        "careers-reviewer": reviewer(120),
      };
    case "long":
      return {
        ...base,
        careers: careers(
          Array.from({ length: 12 }, (_, i) =>
            job(i, {
              title: `${CO[i % CO.length]} International Holdings Incorporated Worldwide`,
              sub: LONG,
            }),
          ),
        ),
        "careers-mail": mail(3),
        "careers-reviewer": reviewer(2),
      };
    case "partial":
      return {
        ...base,
        careers: careers(
          Array.from({ length: 12 }, (_, i) =>
            job(i, i % 2 ? { sub: "", tier: undefined, site: undefined } : { url: undefined }),
          ),
        ),
        "careers-mail": mail(2),
        "careers-reviewer": reviewer(0),
      };
    case "stale":
      return {
        ...base,
        careers: careers(
          Array.from({ length: 20 }, (_, i) => job(i)),
          { updatedAt: iso(60 * 5) },
        ),
        "careers-mail": { ...mail(2), updatedAt: iso(60 * 30) },
        "careers-reviewer": reviewer(3),
      };
    case "nohost":
      return {
        careers: careers(Array.from({ length: 20 }, (_, i) => job(i))),
        "careers-mail": mail(2),
        "careers-reviewer": reviewer(3),
      };
    default:
      return {
        ...base,
        careers: careers(Array.from({ length: 48 }, (_, i) => job(i))),
        "careers-mail": mail(4),
        "careers-reviewer": reviewer(25),
      };
  }
}
