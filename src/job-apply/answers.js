// The answer bank: rows of {pattern, answer, approved}, matched to form fields.
// Grammar of an answer: see resolve(). The person's own settings ride on the bank as `prefs` (bankFrom).

const NEG = /\b(not|no|never|non|none|don'?t|do not|decline|prefer not|without)\b/i;
export const DECLINE =
  /decline|prefer not|not specified|don.?t (wish|want)|do not (wish|want)|not to (answer|say|disclose)|rather not|i do not want/i;
export const clean = (s) =>
  s
    .replace(/[✱*]/g, " ")
    .replace(/\b(required|optional)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

// SECRET:<name> takes the value from the profile; a name it lacks leaves the
// answer blank, so a required field shows in `open` for the person.
// values: a table, first row the headers Pattern, Answer, Approved.
// any SECRET: field the profile lacks blanks the whole answer: a half-filled value is never typed
const fromProfile = (answer, profile) => {
  const names = [...answer.matchAll(/SECRET:(\w+)/g)].map((m) => m[1]);
  if (names.some((k) => profile[k] == null || String(profile[k]).trim() === "")) return "";
  return answer.replace(/SECRET:(\w+)/g, (_, k) => String(profile[k]));
};
export function loadAnswers(values, profile = {}) {
  const [h, ...rows] = values;
  const i = Object.fromEntries(h.map((x, k) => [x, k]));
  return withPrefs(
    rows
      .filter((r) => r[i.Pattern])
      .map((r) => ({
        re: new RegExp(r[i.Pattern], "i"),
        answer: fromProfile(r[i.Answer] ?? "", profile),
        approved: (r[i.Approved] || "").toLowerCase(),
      })),
    profile,
  );
}
// rows: [{pattern, answer, approved}] (answers.json); approved defaults to "yes"
export const bankFrom = (rows, profile = {}) =>
  loadAnswers(
    [
      ["Pattern", "Answer", "Approved"],
      ...rows.map((r) => [r.pattern, r.answer ?? "", r.approved ?? "yes"]),
    ],
    profile,
  );
// profile.places: place patterns, best first; profile.status: the statuses the person holds; profile.gpa: the one GPA number
const US_HELD = /^(us_citizen|us_permanent_resident|us_national)$/;
export function prefsOf(profile = {}) {
  return {
    places: (profile.places || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, "i"))),
    usStatus: (profile.status || []).some((s) => US_HELD.test(s)),
    gpa: profile.gpa ? String(profile.gpa) : "",
  };
}
export const withPrefs = (bank, profile = {}) =>
  Object.assign(bank, { prefs: bank.prefs ?? prefsOf(profile) });
// Canadian province and US state postal codes: a list of codes ("ON") takes the bank's name ("Ontario")
export const REGIONS = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
};
// The option an answer selects, or null when the field has options and none fits.
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
// strict: no "option inside the answer" match ("Degree" inside "Bachelor's Degree"): resolve tries every alternative strict first
export function fitOption(answer, options, strict = false) {
  if (!options?.length) return answer;
  // French forms: Oui/Non are Yes/No.
  if (options.some((o) => /^(oui|non)\b/i.test(o)))
    answer = answer.replace(/^yes\b/i, "Oui").replace(/^no\b/i, "Non");
  const a = answer.toLowerCase(),
    an = norm(answer);
  const exact = options.find((o) => norm(o) === an);
  if (exact) return exact;
  const code = options.find((o) => REGIONS[o.trim()] && norm(REGIONS[o.trim()]) === an);
  if (code) return code;
  if (DECLINE.test(answer)) {
    const d = options.find((o) => DECLINE.test(o));
    if (d) return d;
  }
  if (/^yes\b/.test(a)) {
    const o = options.find((o) =>
      /^(yes|i am (willing|able|authorized)|i can\b|i would|i agree|i accept|i acknowledge|i certify|i consent)/i.test(
        o,
      ),
    );
    if (o) return o;
  }
  if (/^no\b/.test(a)) {
    const o = options.find((o) =>
      /^(no\b|none of (the above|these)|i am not|i cannot|i can't|i do not|i have not|i haven't|i have never|never)/i.test(
        o,
      ),
    );
    if (o) return o;
  }
  // A partial match must keep the answer's negation: "I am not a protected veteran" is never "Protected Veteran".
  // "Other" means the catch-all option ("Other (none of the above)"), not "Other conferences or events".
  if (answer === "Other") {
    const os = options.filter((o) => /^other\b/i.test(o));
    return (
      os.find((o) => /^other\s*$|none of the above|please specify|not listed/i.test(o)) ||
      (os.length === 1 ? os[0] : null)
    );
  }
  // Whole words only: "no" sits inside "north korea", "May" is a word of "May 2027".
  const word = (hay, n) =>
    !!n &&
    new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(
      hay,
    );
  // normalized part match starts at a word: "East Asian" is not inside "Southeast Asian"
  const nword = (hay, n) => new RegExp(`(^|[^a-z0-9])${[...n].join("[^a-z0-9]*")}`, "i").test(hay);
  const fits = (o) =>
    (word(o, answer.trim()) ||
      (!strict && word(answer, o.trim())) ||
      (an.length >= 8 &&
        norm(o).length >= 8 &&
        (nword(o, an) || (!strict && nword(answer, norm(o)))))) &&
    NEG.test(o) === NEG.test(answer);
  // several fit ("Job Boards – Israel", "Job Boards – US"): ours or no region first, then the shortest
  const local = (o) =>
    /canada|united states|\bu\.?s\.?a?\b|north america|global|worldwide/i.test(o)
      ? 0
      : /\s[–—-]\s|\(/.test(o)
        ? 2
        : 1;
  const parts = options.filter(fits).sort((x, y) => local(x) - local(y) || x.length - y.length);
  if (parts.length) return parts[0];
  const year = answer.match(/\b20\d\d\b/);
  if (year) {
    const ys = options.filter((o) => o.includes(year[0]));
    if (ys.length === 1) return ys[0];
  }
  const inRange = rangeOption(answer, options);
  if (inRange) return inRange;
  return null;
}
// PLACES: the person's place patterns (prefs.places), best first.
// An "open to all" option wins. A list: every preferred place, or all of a short one (3 or fewer).
const ANY_PLACE =
  /open to all|all (of the above|locations|listed|offices)|any (location|office|of)|no preference|flexible/i;
export function places(options, many, cities = []) {
  const os = (options || []).filter((o) => !NEG.test(o) && !/^other\b/i.test(o));
  if (!os.length) return null;
  const any = os.find((o) => ANY_PLACE.test(o));
  if (any) return any;
  const rank = (o) => {
    const i = cities.findIndex((re) => re.test(o));
    return i < 0 ? 99 : i;
  };
  if (many) {
    const got = os.length <= 3 ? os : os.filter((o) => rank(o) < 99);
    return got.length ? got.join("; ") : null;
  }
  const best = [...os].sort((a, b) => rank(a) - rank(b))[0];
  return rank(best) < 99 || (os.length <= 3 && !os.some((o) => /^(yes|no)\b/i.test(o)))
    ? best
    : null;
}

// Answer cell grammar: alternatives split on " | ", tried in order.
// "canada:Yes" applies only when the row's Region matches (canada / us / remote);
// "/regex/" picks the first option the regex matches; PLACES: places() (many: a checkbox list); ALL:/regex/ every match; ALLn:/a|b/ at most n, a before b.
export function resolve(answer, options, region, many = false, prefs = {}) {
  for (const strict of [true, false])
    for (let alt of answer.split(/\s\|\s/)) {
      const r = alt.match(/^(canada|us|remote):\s*(.*)$/i);
      if (r) {
        if (r[1].toLowerCase() !== (region || "").toLowerCase()) continue;
        alt = r[2];
      }
      // MAX: the option with the largest number (a pay range list).
      if (alt === "MAX") {
        const n = (o) =>
          Math.max(0, ...(o.replace(/,/g, "").match(/\d+(\.\d+)?/g) || []).map(Number));
        const top = [...(options || [])].sort((x, y) => n(y) - n(x))[0];
        if (top && n(top) > 0) return top;
        continue;
      }
      if (alt === "PLACES") {
        const v = places(options, many, prefs.places);
        if (v !== null) return v;
        continue;
      }
      // ALL:/re/: a checkbox list takes every option the regex matches (languages); ALL3:/a|b|c/: at most 3, ranked by alternative order (NVIDIA "Select 1-3")
      const all = alt.match(/^ALL(\d*):\/(.+)\/$/);
      if (all) {
        const alts = all[2].split(/\|(?![^()]*\))/),
          rank = (o) => alts.findIndex((a) => new RegExp(a, "i").test(o));
        let os = (options || []).filter((o) => new RegExp(all[2], "i").test(o));
        if (all[1])
          os = os
            .map((o, i) => [o, rank(o), i])
            .sort((x, y) => (x[1] < 0 ? 1e9 : x[1]) - (y[1] < 0 ? 1e9 : y[1]) || x[2] - y[2])
            .slice(0, +all[1])
            .sort((x, y) => x[2] - y[2])
            .map((x) => x[0]);
        if (os.length) return os.join("; ");
        continue;
      }
      const rx = alt.match(/^\/(.+)\/$/);
      // A regex without a negation of its own never picks a negated option ("not authorized to work for any employer").
      // "Asian (Not Hispanic or Latino)" is not a negated option
      if (rx) {
        const ok = (o) =>
          NEG.test(rx[1]) || !NEG.test(o.replace(/\(not hispanic or latin[oa]\)/i, ""));
        const o = (options || []).find((o) => new RegExp(rx[1], "i").test(o) && ok(o));
        if (o) return o;
        continue;
      }
      const v = fitOption(alt, options, strict);
      if (v !== null) return v;
    }
  return null;
}
// Status guard: never claim U.S. citizenship or PR the person does not hold (prefs.usStatus), whatever rule order says. KBR 2026-10-23 got "Yes" to "authorized ... as a U.S. citizen or permanent resident?".
// Without U.S. status: sponsorship: rules decide. status: only No or a non-citizen option. foreign/non-U.S. person: only Yes.
const SPONSOR = /sponsor|immigration (support|related)|visa status/i;
const STATUS =
  /(\bu\.?\s?s\.?a?\.?|\bunited states) (citizen|person|national|worker)|\b(citizen|national)s? (or national )?of the (united states|u\.?\s?s\b)|green card|(lawful )?permanent resident/i;
const FOREIGN = /\b(non-(u\.?s\.?|united states)|foreign) (person|national|citizen)/i,
  EMBARGO = /embargo|cuba|iran|north korea|syria/i;
const NEGATIVE =
  /^(no|none|not applicable|n\/a|i am not|i do not)\b|\bnon-(u\.?s|united states)|\bnot an? (u\.?s|united states|citizen|permanent)|neither|none of the/i;
const claimsStatus = (v) => /^yes\b/i.test(v) || (STATUS.test(v) && !NEGATIVE.test(v));
// a Canada-only status question is not a U.S. claim
const canadaOnly = (t) =>
  /canad/i.test(t) && !/u\.s\.|united states|america|green card/i.test(t) && !/\bUSA?\b/.test(t);
// the picked option itself claims status ("Yes, ... as a US Citizen or US Permanent Resident"), whatever the question
const optionClaims = (v) =>
  STATUS.test(v) && !/\bnot\b|\bnon-?(u\.?s|united states)|neither|none of/i.test(v);
export const claims = (text, v, usStatus = false) =>
  !usStatus &&
  (optionClaims(v) ||
    (!SPONSOR.test(text) &&
      (FOREIGN.test(text) && !EMBARGO.test(text)
        ? !/^yes\b/i.test(v)
        : STATUS.test(text) && !canadaOnly(text) && claimsStatus(v))));
// the picked option claims status: a "require sponsorship" option, else its plain "No..." option, if that one claims nothing (Rivian 3-way work-auth). A Yes/No status question still goes to the person
const safeNo = (text, options) => {
  const ok = (options || []).filter((o) => !claims(text, o));
  // a detailed status list → "need visa sponsorship" first, else the plain No
  return (
    ok.find(
      (o) => /\b(require|need)s?\b.{0,30}sponsor/i.test(o) && !/\b(not|never|without)\b/i.test(o),
    ) ??
    ok.find((o) => /^no\b/i.test(o.trim())) ??
    null
  );
};

export function match(fields, answers, region) {
  const filled = [],
    open = [],
    prefs = answers.prefs ?? prefsOf();
  for (const f of fields) {
    const label = clean(f.label);
    // A consent box carries its text in the option; a "no" rule also looks at
    // the options (sponsorship hides inside work-authorization choices).
    const text = f.options?.length === 1 ? `${label} ${f.options[0]}` : label;
    // An upload takes only a FILE: answer, and a text box never takes one ("what we won't see on your resume"). ("transcript from your highest degree" is not the degree rule).
    const isFile = /file/.test(f.kind || f.type || "");
    // an approved rule for this question wins over an option-level block ("U.S. Citizen" inside a work-authorization option); claims() still guards
    const own = answers.find(
      (a) => a.re.test(text) && a.approved === "yes" && !a.answer.startsWith("FILE:"),
    );
    // a seed rule lifts only a block on a status option: claims() already guards that pick
    const seeded = answers.some(
      (a) => a.re.test(text) && a.approved === "seed" && a.answer && !a.answer.startsWith("FILE:"),
    );
    const blocked =
      !own &&
      answers.some(
        (a) =>
          a.approved === "no" &&
          (f.options || []).some((o) => a.re.test(o) && !(seeded && optionClaims(o))),
      );
    const hits = blocked
      ? []
      : answers.filter(
          (a) =>
            a.re.test(text) &&
            (!isFile || a.answer.startsWith("FILE:") || a.approved === "no") &&
            (isFile || !a.answer.startsWith("FILE:")),
        );
    let done = false;
    for (const a of hits) {
      if (a.approved === "no" || !a.answer) break; // the first rule that matches decides, top to bottom
      // REQ: answer only a required field; an optional one stays blank (GPA)
      const req = a.answer.startsWith("REQ:");
      if (req && !f.required) {
        done = true;
        break;
      }
      const v = resolve(
        req ? a.answer.slice(4) : a.answer,
        f.options,
        region,
        f.kind === "checkboxes",
        prefs,
      );
      // A date box takes a date: "Software Engineering" from a "program" rule is the next rule's turn.
      if (v !== null && f.kind === "date" && !/^TODAY$|\b20\d\d\b/.test(v)) continue;
      if (v !== null && claims(text, v, prefs.usStatus)) {
        const no = optionClaims(v) && safeNo(text, f.options);
        if (no) {
          filled.push({ ...f, label, answer: no, raw: `${a.answer} (status guard)` });
          done = true;
        }
        break;
      }
      if (v !== null) {
        filled.push({ ...f, label, answer: v, raw: a.answer });
        done = true;
        break;
      }
    }
    // lone required box whose only option is a bare "I Accept." (Viavi EEO statement): tick it; a "no" rule still wins
    const bare =
      f.options?.length === 1 &&
      /^i (accept|agree|acknowledge|consent)\.?$/i.test(f.options[0].trim());
    if (!done && bare && f.required && !blocked && !hits.some((a) => a.approved === "no")) {
      filled.push({ ...f, label, answer: f.options[0], raw: "lone consent box" });
      done = true;
    }
    // Unmatched or "ask the person" fields stop the row only when required; an
    // optional one (a cover letter on tier B, "anything else") stays blank.
    if (!done && f.required)
      open.push(f.options?.length ? `${label} [${f.options.join(" / ")}]` : label);
  }
  return { filled, open };
}

// "May 2028" against options like "December 2027 - August 2028", "May - Aug
// 2028", "Spring 2028", "Before September 2026", "September 2028 or later": the
// one whose span holds it. Else the nearest single month, within two months
// ("Select the closest date": June 2028).
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const SEASON = { spring: [0, 4], summer: [5, 7], fall: [8, 11], autumn: [8, 11], winter: [0, 1] };
const monthIndex = (s) => {
  const m = s.toLowerCase().match(new RegExp(`\\b${MON}\\s*(20\\d\\d)\\b`));
  return m ? Number(m[2]) * 12 + MONTHS.indexOf(m[1]) : null;
};
function span(o) {
  const l = o.toLowerCase();
  const r = l.match(
    new RegExp(`\\b${MON}\\s*(20\\d\\d)?\\s*(?:-|–|to|through)\\s*${MON}\\s*(20\\d\\d)`),
  );
  if (r) {
    const y2 = Number(r[4]),
      y1 = r[2] ? Number(r[2]) : y2;
    return [y1 * 12 + MONTHS.indexOf(r[1]), y2 * 12 + MONTHS.indexOf(r[3])];
  }
  const se = l.match(/\b(spring|summer|fall|autumn|winter)\s*'?(20)?(\d\d)\b/);
  if (se) {
    const y = 2000 + Number(se[3]);
    return SEASON[se[1]].map((m) => y * 12 + m);
  }
  return null;
}
function rangeOption(answer, options) {
  const at = monthIndex(answer);
  if (at === null) return null;
  for (const o of options) {
    const sp = span(o);
    if (sp && at >= sp[0] && at <= sp[1]) return o;
    const ends = [...o.matchAll(new RegExp(`\\b${MON}\\s*(20\\d\\d)\\b`, "gi"))].map((m) =>
      monthIndex(m[0]),
    );
    if (ends.length === 2 && at >= ends[0] && at <= ends[1]) return o;
    if (ends.length === 1 && /before|prior to|earlier/i.test(o) && at < ends[0]) return o;
    if (ends.length === 1 && /or later|after|and beyond|\+/i.test(o) && at >= ends[0]) return o;
  }
  const near = options
    .map((o) => ({ o, d: monthIndex(o) }))
    .filter((x) => x.d !== null && !span(x.o) && !/before|prior|later|after|beyond/i.test(x.o))
    .map((x) => ({ ...x, d: Math.abs(x.d - at) }))
    .sort((a, b) => a.d - b.d)[0];
  return near && near.d <= 2 ? near.o : null;
}

// A posting only US citizens or green card holders can take: a person without U.S. status cannot meet it, so the row is a skip.
// EEO lines ("regardless of citizenship") do not match: each branch needs a requirement word next to it.
const US_ONLY =
  /(must|required|requires?|only|eligib\w*)\b(?!.{0,40}sponsor).{0,60}\b(u\.?s\.? (citizen(?!ship and immigration)|national|person)|green card|lawful(ly)? permanent resident)|u\.?s\.? citizen(ship)? (is )?required|u\.?s\.? person.{0,40}(itar|as defined|export)|(active|obtain|maintain|eligib\w* (for|to obtain)).{0,30}(secret|security|ts\/sci) clearance/i;
export const usOnly = (text) =>
  (String(text || "")
    .replace(/\s+/g, " ")
    .match(US_ONLY) || [null])[0];
