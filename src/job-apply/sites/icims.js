// iCIMS apply: one posting on any <portal>.icims.com board (or a company page that frames one).
// Same contract and hand-offs as flows/sites/greenhouse.mjs: input { url, answers, region, files, dryRun, screenshot, beforeSubmit }.
//
// The portal draws everything in an iframe (?in_iframe=1). Flow: job page → Apply → email (+ GDPR box, invisible hCaptcha:
// the harness solves it) → new candidate: profile form with "Create a login" (email + the one password in
// applicant.password); known candidate: password prompt. Then a wizard (Candidate Profile, Forms, Questions, EEO, Review),
// each step matched against the answer bank like Workday's.
//
// Field kinds: text, textarea, select (native), radio, checkboxes (one or many), file
import { takeShot } from "../../browser/capture.js";
import { defineFlow } from "../../browser/flow-api.js";
import { clean, match } from "../answers.js";
import { applicantOf } from "../applicant.js";

/** A wizard step the run stopped on before submit (careers reads it back with NOT_SENT). */
export const notSent = (n, m) => `[not sent: wizard step ${n} of ${m}]`;
const DEBUG = process.env.ICIMS_DEBUG;

/** The posting's job page with the framed content asked for: the iframe URL shape, any query dropped. */
export const jobUrl = (link) =>
  link.replace(/[?#].*$/, "").replace(/\/(job|login|candidate)$/, "") + "/job";

/** Every visible form field in the page: label, kind, required, options. Tags controls with data-icf. */
export const FIELDS = `(() => {
  const txt = (e) => (e?.innerText || e?.textContent || "").replace(/\\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const lab = (e) => (e.id && document.querySelector('label[for="' + CSS.escape(e.id) + '"]')) || e.closest("label");
  const els = [...document.querySelectorAll("input, select, textarea")].filter((e) => !["hidden", "submit", "button", "image", "reset", "password"].includes(e.type) && (e.name || e.id) && !/captcha/i.test(e.name + e.id) && (vis(e) || e.type === "file" || e.tagName === "SELECT" && e.id && ((c) => !!c && vis(c))(document.getElementById(e.id + "_icimsDropdown")) || (e.type === "radio" || e.type === "checkbox") && e.closest("label, fieldset, .iCIMS_TableRow, .iCIMS_Table") && vis(e.closest("label, fieldset, .iCIMS_TableRow, .iCIMS_Table"))));
  const out = [], groups = new Map();
  document.querySelectorAll("[data-icf]").forEach((e) => e.removeAttribute("data-icf"));
  let k = 0;
  for (const e of els) {
    const key = e.type === "radio" || e.type === "checkbox" ? e.type + ":" + (e.name || e.id) : "one:" + k;
    if (groups.has(key)) { groups.get(key).els.push(e); continue; }
    const g = { els: [e], id: String(k++) }; groups.set(key, g); out.push(g);
  }
  return out.map((g) => {
    const e = g.els[0], row = e.closest(".iCIMS_TableRow, .iCIMS_Table, fieldset, .form-group") || e.parentElement;
    const own = (x) => { const l = lab(x); return l && !l.querySelector("input[type=checkbox], input[type=radio]") ? txt(l) : txt(l).replace(/\\s+/g, " "); };
    let label = e.type === "radio" || e.type === "checkbox" ? txt(e.closest("fieldset")?.querySelector("legend")) || txt(row?.querySelector(":scope > .iCIMS_InfoMsg_Job, label.iCIMS_Label, .iCIMS_Label, label")) : own(e);
    if (!label) label = e.getAttribute("aria-label") || e.placeholder || "";
    label = label.replace(/^Error:\\s*/i, ""); // a refused field's label: "Error:Active Security Clearance"
    const f = { id: g.id, near: txt(row).slice(0, 300), label, name: e.name || e.id, required: g.els.some((x) => x.required || x.getAttribute("aria-required") === "true") || /\\*/.test(label), options: [], value: "" };
    g.els.forEach((x, j) => x.setAttribute("data-icf", g.id + "-" + j));
    if (e.type === "file") f.kind = "file";
    else if (e.tagName === "SELECT") { f.kind = "select"; f.ajax = e.hasAttribute("icimsdropdown-ajax"); f.options = [...e.options].map((o) => o.text.replace(/\\s+/g, " ").trim()).filter((t) => t && !/^[—–-]+\\s*(make a selection|select|choose)|^please select|^select\\b|^$/i.test(t)); f.value = e.selectedOptions[0]?.text.trim() || ""; if (/^[—–-]+\\s*(make a selection|select)|^please select/i.test(f.value)) f.value = ""; }
    else if (e.tagName === "TEXTAREA") { f.kind = "textarea"; f.value = e.value; }
    else if (e.type === "radio") { f.kind = "radio"; f.options = g.els.map((x) => txt(lab(x)) || x.value); f.value = g.els.filter((x) => x.checked).map((x) => txt(lab(x))).join(";"); }
    else if (e.type === "checkbox") { f.kind = "checkboxes"; f.options = g.els.map((x) => txt(lab(x)) || x.value); if (g.els.length === 1 && (!label || label === f.options[0])) f.label = f.options[0]; f.value = g.els.filter((x) => x.checked).length ? "on" : ""; }
    else { f.kind = "text"; f.value = e.value; f.type = e.type; }
    return f;
  });
})()`;

// portal address check: "Current Zip Code was not recognized. Use this address anyway? [ ] Yes"
export const USE_ANYWAY = /use this address anyway/i;
export const CONSENT =
  /\b(agree|consent|acknowledg\w*|privacy (policy|notice)|i have read|i certify|signature\d*|terms)\b/i; // "Signature1" (Publicis)

/** Pure: the digits a phone box takes (the country code is its own field). */
// the button that sends. lastStep: true/false from "Step N of M (Current Step)", null when the page shows no steps.
// A bare "Submit" with no step text is final (Rivian 2026-12-02: a dry run clicked it as a middle step and sent)
const FINAL = /^(submit( my)? application|finish|complete application|send application)$/i;
export const finalButton = (text, lastStep) =>
  !/profile|keep me|save (&|and) return/i.test(text) &&
  (FINAL.test(text) || (lastStep !== false && /^submit$/i.test(text)));
// any click that may send: a dry run stops before it
export const sends = (text) =>
  !/profile|keep me|save (&|and) return/i.test(text) &&
  /submit|finish|send|apply|complete/i.test(text);
// a click on a step that may be the last: anything but the profile, sign-in or save-for-later
export const mayClickSend = (text) =>
  !/profile|log ?in|sign ?in|keep me|finish later|save (&|and) return|remind me later|not now|skip/i.test(
    text,
  );
const CONFIRMED =
  /thank you for (applying|your (application|interest))|application (has been )?(submitted|received)|we.{0,20}received your application|successfully (submitted|applied)/i;
/** Pure: which frames hold the form. The in_iframe copy wins; else the main page plus any nested frame; chat and captcha widgets never count. */
export const WIDGET =
  /hcaptcha|recaptcha|^about:|textrecruit|chat|livechat|intercom|drift|zendesk|googletagmanager|doubleclick/i;
export function pickScopes(frames, main) {
  const others = frames.filter((f) => f !== main && !WIDGET.test(f.url()));
  const ifr = others.filter((f) => /in_iframe/.test(f.url()));
  // a frame inside the in_iframe copy (GDMS, Keysight 12-03: "Portal Specific Forms" packet on <tenant>.icims.com/forms) holds that step's form
  const inside = (f) => {
    for (let p = f.parentFrame?.(); p; p = p.parentFrame?.()) if (ifr.includes(p)) return true;
    return false;
  };
  return ifr.length ? [...ifr, ...others.filter(inside)] : [main, ...others];
}
/** Pure: the address-lookup result for the street: the one in the city and province, else the first real hit (never "Enter Manually"). */
export const pickAddress = (opts, city = "", province = "") => {
  const real = opts.filter((o) => o && !/enter manually|make a selection/i.test(o));
  const at = (re) =>
    city && real.find((o) => new RegExp(`\\b${city}\\b`, "i").test(o) && (!province || re.test(o)));
  return at(new RegExp(`\\b${province}\\b|ON\\b`, "i")) || real[0] || null;
};
/** Pure: a sign-in or email-entry page (URL ending /login, a password box, the email form): no click there sends an application. */
export const loginPage = (url, hasPassword, hasEmailForm) =>
  /\/login(\?|#|$)/.test(url) || !!hasPassword || !!hasEmailForm;
/** Pure: a select the bank has no rule for but the page itself settles: School (the portal's own "(Not Listed)" beside its "enter your school" box), Degree Completed? ("In Progress": a current student). */
export function structural(f, now = new Date()) {
  // a packet form's signature date, "Today's Date" (JHU APL 12-03): today
  const part = String(f.name).match(/^icims_f_Date_(Month|Date|Year)$/)?.[1];
  if (part === "Year") return String(now.getFullYear());
  if (part)
    return (
      f.options.find((o) =>
        part === "Month"
          ? o.slice(0, 3) === now.toLocaleString("en-US", { month: "short" })
          : +o === now.getDate(),
      ) || null
    );
  if (f.kind !== "select") return null;
  const l = clean(f.label);
  // "If no, please select N/A" with N/A its only option (Peraton 12-04: the companies load after a Yes)
  if (/\bselect N\/A\b/i.test(l) && f.options.length === 1 && /^N\/A$/i.test(f.options[0]))
    return f.options[0];
  if (/^school$/i.test(l)) return f.options.find((o) => /\(not listed\)/i.test(o)) || null;
  if (/^degree (completed|status)\??$/i.test(l))
    return f.options.find((o) => /^in progress$/i.test(o)) || null;
  return null;
}
export const CLOSED =
  /no longer (available|accepting)|(job|position|posting) (has been |is )?(closed|filled|removed|expired)|this job (is )?no longer|page you (are|were) looking for|requested job could not be found|does not exist or is no longer open/i;
/** Pure: HTML entities left in an ajax list's li titles ("Bachelor&#039;s"): the text the select shows. */
export const decodeEntities = (s) =>
  String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
/**
 * Pure: an EEO radio group the page draws without labels (Publicis: values "NotProtectedVeteran", label "") or
 * under a generic heading (ITT: "Lists"): words for the options, a label the bank's EEO rules know.
 */
export function eeoField(f) {
  if (f.kind !== "radio" && f.kind !== "checkboxes") return f;
  const ids =
    f.options.length > 1 &&
    f.options.every((o) => /^[A-Za-z]+$/.test(o)) &&
    f.options.some((o) => /[a-z][A-Z]/.test(o));
  const options = ids
    ? f.options.map((o) => o.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^optout$/i, "Opt out"))
    : f.options;
  if (f.label && !/^(lists?|options?|select one)$/i.test(f.label.trim())) return { ...f, options };
  const all = options.join(" / ");
  const label = /veteran/i.test(all)
    ? "Veteran status"
    : /disabilit/i.test(all)
      ? "Disability status"
      : options.some((o) => /^(fe)?male$/i.test(o))
        ? "Gender"
        : (all.match(/white|asian|black|hispanic|american indian|hawaiian/gi) || []).length >= 2
          ? "Race/Ethnicity"
          : f.label;
  return { ...f, options, label };
}
/** Pure: labels the portal's error names as required ("Active Security Clearance: required."), lowercased. */
export const requiredByError = (errs) =>
  new Set(
    [...errs.join(" ").matchAll(/(?:^|\.\s+|\?\s+)([^.:]{3,300}?[?.]?):\s*required\b/gi)].map((m) =>
      labelKey(m[1]),
    ),
  );
/** Pure: a label as an error names it: lowercased, no trailing punctuation or star. */
export const labelKey = (s) =>
  clean(String(s))
    .toLowerCase()
    .replace(/[\s.?:*]+$/, "");
/** Pure: labels whose box takes digits only ("What is your desired salary?: Please enter a number using only the digits 0 to 9"), lowercased. */
export const digitsByError = (errs) =>
  new Set(
    [
      ...errs
        .join(" ")
        .matchAll(
          /(?:^|\.\s+|trying again\.\s+)([^.:]{3,300}?\??):\s*Please enter a number using only the digits/gi,
        ),
    ].map((m) => labelKey(m[1])),
  );
/** Pure: the digits a digits-only box takes: the answer's own, else the bank's pay answer's ("Flexible ..." → "180000"). */
export const digitsOnly = (a, pay = "") =>
  (String(a)
    .replace(/(\d),(\d{3})/g, "$1$2")
    .match(/\d+/) ||
    String(pay)
      .replace(/(\d),(\d{3})/g, "$1$2")
      .match(/\d+/) || [""])[0];
const MON = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (\d{4})\b/;
/** Pure: "Sep 2024 – Apr 2028" at a line's end: { start: { m: "Sep", y: "2024" }, end } (end null for "Present"). */
export function resumeDates(line) {
  const m = String(line).match(
    new RegExp(`${MON.source}\\s*[–-]\\s*(?:${MON.source}|Present)\\s*$`),
  );
  return m
    ? { start: { m: m[1], y: m[2] }, end: m[3] ? { m: m[3], y: m[4] } : null }
    : { start: null, end: null };
}
/**
 * Pure: the entries of a résumé.txt section ("experience", "education"): "AI Engineer | Correctional Service of Canada   Ottawa, ON | Jan 2026 – May 2026"
 * → { title, company, bullets, start, end }. Education: title is the school, company the degree.
 */
export function resumeJobs(txt, section = "experience") {
  const jobs = [];
  let on = false;
  for (const line of String(txt || "").split("\n")) {
    if (/^\S/.test(line)) {
      on = line.trim().toLowerCase().startsWith(section);
      continue;
    }
    if (!on) continue;
    const m = line.match(/^\s*([^|–]{2,60}?)\s+\|\s+(.+?)(?:\s{2,}(.*))?$/);
    const where = (m?.[3] || "").split("|")[0].trim(); // "Toronto, ON", "Ottawa, ON (Remote)", "" (Solana)
    if (m)
      jobs.push({
        title: m[1].trim(),
        company: m[2].trim().replace(/\s*\([^)]*\)$/, ""),
        city: where.includes(",") ? where.split(",")[0].trim() : "",
        prov: where.match(/,\s*([A-Z]{2})\b/)?.[1] || "",
        bullets: [],
        ...resumeDates(line),
      });
    else if (jobs.length && /^\s*–/.test(line))
      jobs.at(-1).bullets.push(line.replace(/^\s*–\s*/, "").trim());
  }
  return jobs;
}
const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9$%'.,]+/g, " ")
    .trim();
/**
 * Pure: the employer of a résumé-parsed entry whose Employer box the parse left blank (PPL, Bank of China: the company sits in
 * the description). Only a résumé company: the one the description names or quotes a bullet of, else the one title. Null when unsure.
 */
export function employerFromResume(jobs, { desc = "", title = "" } = {}) {
  const d = norm(desc),
    one = (js) => (new Set(js.map((j) => j.company)).size === 1 ? js[0].company : null);
  if (d) {
    const hit = one(
      jobs.filter(
        (j) =>
          d.includes(norm(j.company)) ||
          j.bullets.some((b) => norm(b).length >= 30 && d.includes(norm(b).slice(0, 40))),
      ),
    );
    if (hit) return hit;
  }
  return title ? one(jobs.filter((j) => norm(j.title) === norm(title))) : null;
}
const PROV = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
};
/** Pure: a work entry's box ("-1_PersonProfileFields.rcf3212", Bank of China's saved "1013006_…") or a parse-made entry ("-4222666_…"). */
export const resumeBox = (name) =>
  /^-\d{4,}_/.test(name) || /^-?\d+_PersonProfileFields\.rcf\d+/.test(name);
/**
 * Pure: résumé answers for boxes the parse left blank: education start and graduation date parts (JHU: "…EducationStartDate_Month"),
 * and work entries ("…PersonProfileFields.rcfNNNN": Employer, Title, City, start and end Month/Day/Year, Reason for Leaving, current job).
 * An entry's job: the one its Employer names, else employerFromResume, else (a blank entry, Garmin: no parse) the next unnamed job.
 * Date stems in page order: start, then end. A current job (no end): end blank, reason "N/A". Map name → answer.
 */
export function resumeFills(fields, txt, leave = "Term ended") {
  const out = new Map(),
    edu = resumeJobs(txt, "education")[0],
    jobs = resumeJobs(txt);
  const PART = /_(Month|Date|Year)$/;
  const part = (f, d) => {
    const p = f.name.match(PART)?.[1];
    if (!d || !p) return null;
    if (p === "Year") return d.y;
    return p === "Month"
      ? f.options.find((o) => o.slice(0, 3).toLowerCase() === d.m.toLowerCase()) || d.m
      : f.options.find((o) => /^0?1$/.test(o.trim())) || "1";
  };
  const has = (f, a) => f.options.some((o) => o.toLowerCase() === a.toLowerCase());
  // over: the résumé's value over one the box holds; a select only when it has the option
  const put = (f, a, over = false) => {
    if (f && a && (!f.value || (over && f.value !== a && (f.kind !== "select" || has(f, a)))))
      out.set(f.name, a);
  };
  if (edu)
    for (const f of fields) {
      const k = f.name.match(/(EducationStartDate|GraduationDate)_(Month|Date|Year)$/)?.[1];
      if (k) put(f, part(f, k === "GraduationDate" ? edu.end : edu.start));
    }
  const entries = new Map();
  for (const f of fields) {
    const k = f.name.match(/^(-?\d+_)PersonProfileFields\.rcf\d+/)?.[1];
    if (k) {
      if (!entries.has(k)) entries.set(k, []);
      entries.get(k).push(f);
    }
  }
  const box = (es, re) => es.find((f) => re.test(f.label) && !PART.test(f.name));
  const named = new Set(
    [...entries.values()]
      .flatMap((es) =>
        es
          .filter((f) => f.kind === "text" && /employer|company/i.test(f.label))
          .map((f) => norm(f.value)),
      )
      .filter(Boolean),
  );
  const free = jobs.filter((j) => !named.has(norm(j.company)));
  for (const es of entries.values()) {
    const emps = es.filter(
        (f) => f.kind === "text" && /employer|company/i.test(f.label) && !PART.test(f.name),
      ),
      emp = emps[0],
      title = box(es, /\btitle\b/i),
      desc = box(es, /description|responsibilit|duties/i);
    const stems = [
      ...new Set(es.filter((f) => PART.test(f.name)).map((f) => f.name.replace(PART, ""))),
    ];
    if (emps.length !== 1) continue;
    let job;
    if (emp.value) job = jobs.find((j) => norm(j.company) === norm(emp.value));
    else if (title?.value || desc?.value) {
      const c = employerFromResume(jobs, { desc: desc?.value, title: title?.value });
      job = c && jobs.find((j) => j.company === c);
    }
    // a blank entry takes the next job only when it is a work entry: a start and end date (not a References block's "Company")
    else if (stems.length === 2) job = free.shift();
    if (!job) continue;
    put(emp, job.company);
    put(title, job.title);
    // where: the résumé's own, over a profile default (Bank of China: every entry the home city)
    const prov = PROV[job.prov];
    if (job.city && prov) {
      put(box(es, /^city$/i), job.city, true);
      put(box(es, /^country$/i), "Canada", true);
      put(box(es, /^(state|province)/i), prov, true);
    }
    if (desc?.kind === "textarea") put(desc, job.bullets.join("\n"));
    for (const f of es) {
      const i = stems.indexOf(f.name.replace(PART, ""));
      if (i === 0) put(f, part(f, job.start));
      if (i === 1) put(f, part(f, job.end));
    }
    put(box(es, /reason for leaving/i), job.end ? leave : "N/A"); // profile.leave_reason (Medpace 12-03)
    const cur = es.find(
      (f) =>
        f.kind === "select" &&
        /current (job|employer|position)|currently (work|employed)|still employed/i.test(f.label),
    );
    put(cur, job.end ? "No" : "Yes");
  }
  return out;
}
// a dependent list before its parent is set (Garmin work State: "No Results"; JHU: "No states available")
export const NO_OPTIONS = /^no (results|states available|options)\b/i;
// a source list's follow-up box: "Please specify", Keysight's "If applicable, please provide info."
export const SOURCE_FOLLOWUP =
  /^(please specify( further)?|if applicable,? please provide info\.?)$/i;
export const phoneDigits = (a) => String(a).replace(/\D/g, "").slice(-10);

/** Pure: a text answer shaped for the box: phone digits, city without province, a single GPA, a number for a number box. */
export function shape(f, a) {
  if (/phone|mobile|cell/i.test(f.label) && !/type/i.test(f.label)) return phoneDigits(a);
  if (/^city\b/i.test(f.label)) return a.split(",")[0].trim();
  if (/overall result|\bgpa\b|grade point/i.test(f.label)) return "3.5";
  if (f.type === "number" && !/^-?\d+(\.\d+)?$/.test(a.trim())) {
    const ns = a.replace(/(\d),(\d{3})/g, "$1$2").match(/\d+(\.\d+)?/g) || [];
    return ns.length === 1 ? ns[0] : a;
  }
  return a;
}

export const icimsApply = defineFlow({
  site: "icims",
  name: "icims-apply",
  /**
   * input: { url, answers, region, files: { resume, attach, transcript }, dryRun, screenshot, beforeSubmit }
   * out:   { status: "submitted" | "filled", filled: [{label, answer}], screenshot? }
   */
  async run(fp, input) {
    const page = fp.page,
      host = new URL(input.url).host,
      started = Date.now();
    const applicant = applicantOf(fp, input),
      { email: EMAIL, password: pw, profile } = applicant;
    const remember = (h) => applicant.accounts.remember("icims", h);
    // the content frame: the portal's in_iframe copy (never the hCaptcha frames)
    const ui = () =>
      page.frames().find((f) => /in_iframe/.test(f.url()) && !/hcaptcha/.test(f.url())) ||
      page.mainFrame();
    // a step's questions can sit in a nested frame (forms on the portal's own host): every frame but the captcha's
    const scopes = () => pickScopes(page.frames(), page.mainFrame());
    const body = async () =>
      (
        await Promise.all(
          scopes().map((f) => f.evaluate(() => document.body?.innerText || "").catch(() => "")),
        )
      )
        .join(" ")
        .replace(/\s+/g, " ");
    const errors = () =>
      ui()
        .evaluate(() =>
          [
            ...document.querySelectorAll(
              ".iCIMS_ErrorText, .iCIMS_Error, .field-validation-error, [role=alert], .iCIMS_InfoMsg_Error, .error",
            ),
          ]
            .filter((e) => e.getBoundingClientRect().height > 0)
            .map((e) => e.innerText.replace(/\s+/g, " ").trim())
            .filter((t) => t && !/^required\.?$/i.test(t)),
        )
        .catch(() => []);
    const shoot = async () => {
      if (input.screenshot) await takeShot(page, { path: input.screenshot, fullPage: !input.film });
      return input.screenshot;
    };

    // --- job page → Apply ----------------------------------------------------
    await fp.open(input.url, { allowWall: true });
    await fp.wait(4_000);
    const APPLY =
      "a.iCIMS_ApplyOnlineButton, a:has-text('Apply for this job online'), a:has-text('Create Profile & Apply'), a:has-text('Apply now'), a:has-text('Apply')";
    for (
      let t = 0;
      t < 10 &&
      !(await ui()
        .locator(APPLY)
        .first()
        .isVisible()
        .catch(() => false));
      t++
    )
      await fp.wait(1_500);
    if (
      !(await ui()
        .locator(APPLY)
        .first()
        .isVisible()
        .catch(() => false))
    )
      fp.human(
        CLOSED.test(await body()) || /\/jobs\/search/.test(fp.url())
          ? "posting closed"
          : `no Apply button at ${fp.url()}`,
      );
    if (/already applied|you have applied/i.test(await body()))
      return { status: "submitted", filled: [{ label: "note", answer: "already applied" }] };
    await ui().locator(APPLY).first().click({ noWaitAfter: true }); // slow portals: the poll below waits
    await fp.wait(4_000);

    // --- email → new candidate (profile with a login) or known candidate (password) ---
    const EMAILBOX = "#email, input[name=loginName], input[type=email]";
    for (let t = 0; t < 12; t++) {
      // the portal's next page: email, password, or the wizard itself
      if (
        (await ui()
          .locator(`${EMAILBOX}, input[type=password]`)
          .first()
          .isVisible()
          .catch(() => false)) ||
        /Step\s+\d+\s+of/.test(await body())
      )
        break;
      await fp.wait(1_500);
    }
    if (DEBUG)
      console.error(
        "EMAIL?",
        await ui()
          .locator(EMAILBOX)
          .first()
          .isVisible()
          .catch(() => false),
        await ui().locator("#enterEmailSubmitButton").count(),
        fp.url(),
      );
    if (
      (await ui()
        .locator(EMAILBOX)
        .first()
        .isVisible()
        .catch(() => false)) &&
      (await ui().locator("#enterEmailSubmitButton").count())
    ) {
      await ui().locator(EMAILBOX).first().fill(EMAIL);
      // some portals (Atlassian) ask a consent type first: "Continue" over "I accept"
      const gt = ui().locator("#gdpr_consent_type");
      if (await gt.count())
        await gt.selectOption({ label: "Continue" }).catch(() => gt.selectOption({ index: 1 }));
      // #accept_gdpr, #accept_privacy (Rivian: "I confirm I have read the Candidate Data Privacy Notice"): Next stays disabled until ticked
      for (const box of await ui()
        .locator("#enterEmailForm input[type=checkbox][id^=accept], #accept_gdpr")
        .all())
        await box.check({ force: true }).catch(() => {});
      // Federated: the email page also asks the phone (custom country list, not a select)
      if (
        await ui()
          .locator("#dropdown.dropdown-select")
          .isVisible()
          .catch(() => false)
      ) {
        await ui().locator("#dropdown").click({ force: true });
        await fp.wait(500);
        await ui().locator("#dropdownOptions li[value=CA]").first().click({ force: true });
        await fp.wait(500);
        const ph = phoneDigits(profile.phone || "");
        if (ph)
          await ui()
            .locator("[name=css_phoneNumber], [id=css_phoneNumber]")
            .first()
            .fill(ph, { timeout: 5_000 });
      }
      await ui().locator("#enterEmailSubmitButton").click({ noWaitAfter: true });
      // the invisible hCaptcha: the harness's solver
      for (let t = 0; t < 8; t++) {
        await fp.wait(2_500);
        if (await ui().locator("input[type=password], #PersonProfileFields\\.Password").count())
          break;
        const c = await fp.captcha().catch(() => null);
        if (c?.kind && c.solved === false)
          fp.human(`captcha not solved (${c.reason ?? "unknown"})`);
        if (
          !c?.kind &&
          t > 2 &&
          !(await ui()
            .locator("#enterEmailSubmitButton")
            .isVisible()
            .catch(() => false))
        )
          break;
      }
      await fp.wait(3_000);
    }
    // a known candidate: password prompt (single password box, no re-enter)
    const pwBoxes = () =>
      ui()
        .locator("input[type=password]")
        .count()
        .catch(() => 0);
    if ((await pwBoxes()) === 1) {
      await ui().locator("input[type=password]").first().fill(pw);
      await ui()
        .locator("input[type=submit], button[type=submit], a.iCIMS_Action_Button")
        .filter({ hasText: /log ?in|sign ?in|next|continue|submit/i })
        .first()
        .click();
      await fp.wait(5_000);
      if ((await pwBoxes()) === 1)
        fp.human(
          `${host}: sign-in refused: ${(await errors()).join("; ").slice(0, 200) || "password not accepted (account made under another password)"}`,
        );
    }

    // --- wizard --------------------------------------------------------------
    const filled = [],
      done = new Set();
    let sourced = false;
    const ddOpts = new Map(),
      ddTry = new Map(),
      ddRaw = new Map(); // ajax dropdown id → its options; load attempts; decoded option → li title
    let prev = "",
      stuck = 0,
      uploaded = false,
      verified = false;
    const waited = new Set(); // step signatures already given the late-draw wait
    // past a click that may send (the mark), a stop on a later wizard step that still asks carries the not-sent tag (jobs/apply-result.mjs)
    let marked = false,
      tag = "";
    const human = (m) => fp.human(tag + m);
    const forced = new Set(),
      digits = new Set(); // labels the portal's error names: required; digits only
    let pay = null; // the bank's pay answer, for a digits-only box
    // a country combobox lists a few (USA) while it loads: search it for the bank's country (Blackhawk, Dayton Freight 12-03)
    const search = async (sc, id) => {
      if (!/Country$/.test(id)) return;
      const c = match(
        [{ id: "country", label: "Country", kind: "text", required: true, options: [] }],
        input.answers,
        input.region,
      ).filled[0]?.answer;
      if (c) {
        await sc
          .locator(`[id="${id}_icimsDropdown_ctnr"] input.dropdown-search`)
          .pressSequentially(c, { delay: 60, timeout: 5_000 })
          .catch(() => {});
        await fp.wait(1_500);
      }
    };
    let rtxt = null; // résumé.txt, for blank résumé boxes
    for (let step = 0; step < 14; step++) {
      await fp.wait(2_000);
      const text = await body();
      const here = text.match(/Step\s+(\d+)\s+of\s+(\d+)\.[^()]*\(Current Step\)/i);
      tag =
        marked &&
        here &&
        !CONFIRMED.test(text) &&
        (
          await Promise.all(
            scopes().map((f) =>
              f
                .locator("input:visible, select, textarea:visible")
                .count()
                .catch(() => 0),
            ),
          )
        ).some(Boolean)
          ? `${notSent(here[1], here[2])} `
          : "";
      if (DEBUG)
        console.error(
          "FRAMES",
          page.frames().map((f) => f.url().slice(0, 140)),
        );
      const title =
        text.match(/Step\s+\d+\s+of\s+\d+\.\s+([^()]+)\(Current Step\)/i)?.[1].trim() || "";
      const sig = title + "|" + fp.url().replace(/[?#].*$/, "");
      stuck = sig === prev ? stuck + 1 : 0;
      prev = sig;
      // the same step again: the portal refused it. Its error names fields it requires (an optional-looking select, UHS) and digits-only boxes (W&S salary)
      if (stuck) {
        const errs = await errors();
        for (const l of requiredByError(errs)) forced.add(l);
        for (const l of digitsByError(errs)) digits.add(l);
      }
      if (stuck >= 2) {
        // the portal says which question is "required": name the blank ones
        const err = (await errors()).join(" ").toLowerCase(),
          blank = [];
        for (const sc of scopes())
          for (const f of await sc.evaluate(FIELDS).catch(() => [])) {
            const l = clean(f.label);
            if (
              !f.value &&
              l.length > 3 &&
              !/^-\d{4,}_/.test(f.name) &&
              (err.includes(l.slice(0, 50).toLowerCase()) || forced.has(labelKey(l)))
            )
              blank.push(
                `${l.slice(0, 300)}${(f.options.length ? f.options : ddOpts.get(f.name) || []).length ? ` [${(f.options.length ? f.options : ddOpts.get(f.name)).join(" / ")}]` : ""}`,
              );
          }
        if (blank.length)
          human(`no answer for ${blank.map((q) => `"${q}"`).join(", ")}`.slice(0, 1500));
      }
      if (stuck >= 3)
        human(
          `stuck on "${title || fp.url()}": ${(await errors()).join("; ").slice(0, 300) || "no error shown"}`,
        );
      if (
        CLOSED.test(text) &&
        !(
          await Promise.all(scopes().map((f) => f.locator("input, select, textarea").count()))
        ).some(Boolean)
      )
        human("posting closed");

      // The résumé first (the portal parses it into the profile), once.
      const fileAt = async () => {
        for (const sc of scopes()) {
          const l = sc.locator("input[type=file]").first();
          if (await l.count()) return l;
        }
        return null;
      };
      const file = await fileAt();
      if (!uploaded && input.files?.resume && file) {
        await file.setInputFiles(input.files.resume);
        uploaded = true;
        for (let w = 0; w < 30_000; w += 1_000) {
          await fp.wait(1_000);
          if (/uploaded|replace resume|\.pdf/i.test(await body())) break;
        }
        await fp.wait(3_000);
        filled.push({ label: "Resume/CV", answer: "resume" });
      }

      // Fields, in passes: an answer can open the next (country → state).
      let read = 0; // boxes read on this step
      for (let pass = 0; pass < 4; pass++) {
        const SC = scopes(),
          raw = [];
        // iCIMS's ajax dropdowns hold only the placeholder: open each one's combobox and read the list (kept per name; a dependent list, a state, loads after its country)
        for (const sc of SC) {
          const ids = await sc
            .evaluate(() =>
              [...document.querySelectorAll("select[icimsdropdown-ajax]")]
                .filter(
                  (e) =>
                    e.getBoundingClientRect().height > 0 ||
                    (document.getElementById(e.id + "_icimsDropdown")?.getBoundingClientRect()
                      .height || 0) > 0,
                )
                .map((e) => e.id),
            )
            .catch(() => []);
          for (const id of ids) {
            if (ddOpts.get(id)?.length || (ddTry.get(id) || 0) >= 3) continue;
            ddTry.set(id, (ddTry.get(id) || 0) + 1);
            await sc
              .locator(`[id="${id}_icimsDropdown"]`)
              .click({ force: true, timeout: 3_000 })
              .catch(() => {});
            await fp.wait(1_200);
            await search(sc, id);
            const titles = await sc
              .evaluate(
                (i) =>
                  [...document.querySelectorAll(`[id="${i}_dropdown-results"] li`)]
                    .map((li) => li.title)
                    .filter((t) => t && !/make a selection/i.test(t)),
                id,
              )
              .then((ts) => ts.filter((t) => !NO_OPTIONS.test(t)))
              .catch(() => []);
            ddRaw.set(id, new Map(titles.map((t) => [decodeEntities(t), t]))); // JHU APL 12-02: li title "Bachelor&#039;s", the select shows "Bachelor's"
            ddOpts.set(id, titles.map(decodeEntities));
            await page.keyboard.press("Escape");
          }
        }
        for (const [si, sc] of SC.entries())
          for (const f of await sc.evaluate(FIELDS).catch(() => []))
            raw.push({ ...f, sc: si, name: f.name, id: `${si}.${f.id}` });
        read += raw.length;
        const at = (f, j = 0) => SC[f.sc].locator(`[data-icf="${f.id.split(".")[1]}-${j}"]`);
        // "Please specify" after a source list asks which site: the source rule answers it
        if (DEBUG)
          console.error(
            "RAW",
            JSON.stringify(
              raw.map((f) => [f.name, f.kind, f.label.slice(0, 25), f.options.length, f.value]),
            ),
          );
        for (const f of raw) {
          if (f.ajax && !f.options.length) f.options = ddOpts.get(f.name) || [];
          f.options = f.options.filter((o) => !NO_OPTIONS.test(o));
        }
        // a repeated step: a box the portal blanked (Blackhawk: Country) or refused as not digits (W&S salary: "Flexible ...") is filled again
        if (stuck && pass === 0)
          for (const f of raw) if (!f.value || digits.has(labelKey(f.label))) done.delete(f.name);
        let fields = raw.map((f, i) =>
          eeoField({
            ...f,
            label:
              SOURCE_FOLLOWUP.test(clean(f.label)) &&
              (sourced || /hear about|how did you/i.test(raw[i - 1]?.label || ""))
                ? "How did you hear about us? Please specify"
                : clean(f.label),
          }),
        );
        for (const f of fields) if (forced.has(labelKey(f.label))) f.required = true;
        // the account's own boxes are not questions
        // résumé-parsed entries: the parser's own text stays. Blank résumé boxes (dates, work entries) from résumé.txt: PPL and Bank of China (employer in the description, box not
        // marked required), ICE ("Job Title", "Responsibilities"), JHU (education start date), Garmin (no parse at all)
        const rf = resumeFills(
          fields,
          (rtxt ??= applicant.resumeText || ""),
          profile.leave_reason || undefined,
        );
        const parsed = fields.filter((f) => resumeBox(f.name) && !rf.has(f.name));
        for (const f of parsed)
          if (
            !f.value &&
            f.required &&
            !/Address|Zip|City|State|Country|Description|Month|Day|Year/i.test(f.label + f.name)
          )
            human(`the résumé parse left "${f.label}" empty`);
        fields = fields.filter((f) => !parsed.includes(f));
        const acct = fields.filter((f) => /\.(Login|Password|Password_Confirm)$/.test(f.name));
        // "If you answered Yes to the above ...": a follow-up that stays blank when the answer above is No
        fields = fields.filter(
          (f) => !(f.kind === "text" && !f.required && /^if (you )?(answered )?yes/i.test(f.label)),
        );
        // a select with no options yet waits for the pass after the one that opens it
        fields = fields.filter(
          (f) =>
            !acct.includes(f) &&
            f.kind !== "file" &&
            !done.has(f.name) &&
            !(f.kind === "select" && !f.options.length),
        );
        // street: a type-to-search combobox (address lookup): type the street, take the first result
        for (const f of raw.filter(
          (f) => /AddressStreet1$/.test(f.name) && f.ajax && !f.value && !done.has(f.name),
        )) {
          const street = profile.street;
          if (!street) continue;
          const dd = (x) => SC[f.sc].locator(`[id="${f.name}${x}"]`);
          await dd("_icimsDropdown")
            .click({ force: true, timeout: 3_000 })
            .catch(() => {});
          await fp.wait(600);
          await dd("_icimsDropdown_ctnr")
            .locator("input.dropdown-search")
            .pressSequentially(street, { delay: 60 })
            .catch(() => {});
          const prof = profile,
            list = dd("_dropdown-results").locator("li[title]");
          let first = null;
          for (let w = 0; w < 8 && !first; w++) {
            await fp.wait(1_000);
            first = pickAddress(
              await list.evaluateAll((l) => l.map((x) => x.title)).catch(() => []),
              prof.city,
              prof.province,
            );
          }
          if (!first) human(`address lookup gave no result for the street`);
          await dd("_dropdown-results")
            .locator(`li[title="${first.replace(/"/g, '\\"')}"]`)
            .first()
            .click({ force: true });
          await fp.wait(1_500);
          done.add(f.name);
          filled.push({ label: f.label, answer: "[profile]" });
        }
        // structural selects: the phone is a mobile, the address a home
        for (const f of fields.filter((f) => /(Phone|Address)Type$/.test(f.name))) {
          // "Mobile", "Personal Mobile" (Rambus), "Cell"
          const re = /Phone/.test(f.name) ? /mobile|cell/i : /home/i,
            want = f.options.find((o) => re.test(o));
          if (!want) human(`no ${re.source} option in "${f.label}" [${f.options.join(" / ")}]`);
          if (f.value !== want)
            await at(f)
              .selectOption({ label: want })
              .catch(() => human(`could not select "${want}" in "${f.label}"`));
          done.add(f.name);
        }
        // one consent box (acknowledgement, signature, privacy): tick it, as flows/form.mjs does for consent groups
        for (const f of fields.filter(
          (f) =>
            f.kind === "checkboxes" &&
            f.options.length === 1 &&
            (CONSENT.test(`${f.label} ${f.options[0]} ${f.near}`) || USE_ANYWAY.test(f.near)),
        )) {
          await at(f).evaluate((c) => {
            if (!c.checked) c.click();
          });
          done.add(f.name);
          filled.push({ label: f.near.slice(0, 60) || f.label, answer: "ticked" });
        }
        fields = fields.filter((f) => !done.has(f.name));
        for (const f of acct) {
          await at(f).fill(EMAIL);
          done.add(f.name);
        }
        // a new candidate's login: the password and its re-entry (not in FIELDS: they are no question)
        for (const sc of SC) {
          const pws = sc.locator("input[type=password]:visible");
          for (let j = 0; j < (await pws.count()); j++)
            if (!(await pws.nth(j).inputValue())) await pws.nth(j).fill(pw);
        }
        if (!fields.length) break;
        // "Number" under Phones is the phone number
        for (const f of fields) if (/phonenumber$/i.test(f.name)) f.label = "Phone Number";
        // a select the portal requires that loaded no options: no answer can take
        for (const f of raw)
          if (
            f.kind === "select" &&
            !f.options.length &&
            !f.value &&
            forced.has(labelKey(f.label)) &&
            (ddTry.get(f.name) || 0) >= 3
          )
            human(`the dropdown "${clean(f.label)}" loaded no options`);
        const m = match(
            fields.filter((f) => !rf.has(f.name)),
            input.answers,
            input.region,
          ),
          hits = m.filled;
        for (const f of fields)
          if (rf.has(f.name)) hits.push({ ...f, answer: rf.get(f.name), raw: "résumé" });
        // packet date parts: a shown "Dec" can hold a blank value (GDMS 12-04)
        for (const f of fields)
          if (!hits.some((h) => h.id === f.id) && (!f.value || /^icims_f_Date_/.test(f.name))) {
            const a = structural(f);
            if (a) {
              hits.push({ ...f, answer: a, raw: "page default" });
              m.open = m.open.filter((q) => !q.startsWith(f.label));
            }
          }
        // a box the résumé parse (or an earlier visit) already filled is no open question
        const held = new Set(
          fields.filter((f) => f.value && !hits.some((h) => h.id === f.id)).map((f) => f.label),
        );
        // a label two boxes share ("Month": graduation held, start blank, JHU) is held only when no box of it is blank
        for (const f of fields)
          if (!f.value && !hits.some((h) => h.id === f.id)) held.delete(f.label);
        // a held "Did You Graduate?" is the portal's default (Yes), not the bank's answer
        for (const f of fields)
          if (f.kind === "select" && /graduat/i.test(f.label) && !hits.some((h) => h.id === f.id))
            held.delete(f.label);
        const open = m.open.filter((q) => !held.has(q.replace(/ \[.*\]$/, "")));
        for (const f of fields)
          if (
            f.kind === "select" &&
            /graduat/i.test(f.label) &&
            !hits.some((h) => h.id === f.id) &&
            !open.some((q) => q.startsWith(f.label))
          )
            open.push(`${f.label} [${f.options.join(" / ")}]`);
        if (DEBUG)
          console.error(
            "OPEN",
            JSON.stringify(m.open),
            JSON.stringify(fields.map((f) => [f.label.slice(0, 20), f.kind, f.options.length])),
          );
        if (open.length)
          human(`no answer for ${open.map((q) => `"${q}"`).join(", ")}`.slice(0, 1500));
        if (DEBUG)
          console.error(
            `STEP ${step} "${title}" pass ${pass}\n` +
              hits
                .map(
                  (f) =>
                    `  ${f.kind.padEnd(8)} ${f.label.slice(0, 50)} => ${/SECRET/.test(f.raw) ? "[profile]" : f.answer}`,
                )
                .join("\n"),
          );
        let grew = false;
        for (const f of hits) {
          const el = (j = 0) => at(f, j);
          let a = f.answer;
          if (f.kind === "text" || f.kind === "textarea") {
            a = shape(f, a);
            if (digits.has(labelKey(f.label))) {
              pay ??=
                match(
                  [
                    {
                      id: "pay",
                      label: "Expected pay (salary expectation)",
                      kind: "text",
                      required: true,
                      options: [],
                    },
                  ],
                  input.answers,
                  input.region,
                ).filled[0]?.answer || "";
              a = digitsOnly(a, pay);
              if (!a) human(`no digits for "${f.label}"`);
            }
            if (a === "TODAY") {
              const d = new Date();
              a = `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
            }
            if (f.value !== a) {
              await el().fill(a);
              await page.evaluate(() => document.activeElement?.blur?.()).catch(() => {});
            }
          } else if (f.kind === "select") {
            if (f.value && f.value.toLowerCase() === a.toLowerCase()) {
              done.add(f.name);
              filled.push({ label: f.label, answer: f.answer });
              continue;
            }
            // "Other" on a source list opens a follow-up (a staffing agency name here): a job-board option ends there
            if (/hear about|how did you|\bsource\b/i.test(f.label) && /^other\b/i.test(a))
              a =
                f.options.find((o) => /job board/i.test(o)) ||
                f.options.find((o) => /career (page|site)|website|internet|online/i.test(o)) ||
                a;
            const opt =
              f.options.find((o) => o === a) ||
              f.options.find((o) => o.toLowerCase() === a.toLowerCase());
            if (!opt)
              human(
                `no option "${a}" in "${f.label}" (options: ${f.options.slice(0, 8).join(" / ")})`,
              );
            // ajax attr but no combobox drawn (Rivian Current Industry): a plain select
            if (f.ajax && !(await SC[f.sc].locator(`[id="${f.name}_icimsDropdown"]`).count()))
              await el().selectOption({ label: opt });
            else if (f.ajax) {
              // the combobox's own list: click the option, then check the select took it
              const id = f.name;
              await SC[f.sc].locator(`[id="${id}_icimsDropdown"]`).click({ force: true });
              await fp.wait(600);
              await search(SC[f.sc], id);
              const li = ddRaw.get(id)?.get(opt) || opt; // the raw title: entities and all
              await SC[f.sc]
                .locator(`[id="${id}_dropdown-results"] li[title="${li.replace(/"/g, '\\"')}"]`)
                .first()
                .click({ force: true });
              await fp.wait(600);
              if (
                decodeEntities(
                  await el().evaluate((e) => e.selectedOptions[0]?.text.trim() || ""),
                ) !== opt
              )
                human(`the dropdown "${f.label}" did not take "${opt}"`);
            } else await el().selectOption({ label: opt });
            grew = true; // a country opens its states
          } else if (f.kind === "radio") {
            const j = f.options.indexOf(a);
            if (j < 0) human(`no option "${a}" in "${f.label}"`);
            await el(j).evaluate((r) => r.click());
          } else if (f.kind === "checkboxes") {
            const want = new Set(
              a.split(/\s*;\s*/).map((w) => {
                const j = f.options.indexOf(w);
                if (j < 0) human(`no option "${w}" in "${f.label}"`);
                return j;
              }),
            );
            for (let j = 0; j < f.options.length; j++)
              await el(j).evaluate((c, on) => {
                if (c.checked !== on) c.click();
              }, want.has(j));
          }
          done.add(f.name);
          if (/hear about|how did you/i.test(f.label)) sourced = true;
          filled.push({ label: f.label, answer: f.answer });
          await fp.wait(250);
        }
        if (!grew) break;
        await fp.wait(1_500);
      }

      // Next: the step's own button. The last step's button sends the application.
      const SCb = scopes(),
        buttons = [];
      for (const [si, sc] of SCb.entries())
        buttons.push(
          ...(await sc
            .evaluate(() =>
              [
                ...document.querySelectorAll(
                  "input[type=submit], button[type=submit], button, a.iCIMS_Action_Button, input[type=button]",
                ),
              ]
                .filter(
                  (b) =>
                    b.getBoundingClientRect().height > 0 &&
                    !/icims-social|keepMeAlive|Google Drive|Dropbox|OneDrive|My Computer|Replace Resume|Add More/i.test(
                      b.id + (b.innerText || b.value || ""),
                    ),
                )
                .map((b, j) => {
                  b.setAttribute("data-icb", j);
                  return {
                    j,
                    text: (b.innerText || b.value || "").replace(/\s+/g, " ").trim(),
                    id: b.id,
                  };
                }),
            )
            .catch(() => [])
            .then((bs) => bs.map((b) => ({ ...b, sc: si })))),
        );
      if (DEBUG) console.error("BUTTONS", JSON.stringify(buttons));
      // "Submit" also moves a middle step on; only the last step's (or an explicit application one) sends
      const stepNo = text.match(/Step\s+(\d+)\s+of\s+(\d+)\.[^()]*\(Current Step\)/i),
        lastStep = !!stepNo && stepNo[1] === stepNo[2];
      // iCIMS's central login offers a passkey: decline it
      if (/login\.icims\.com.*webauthn/.test(fp.url())) {
        const later = buttons.find((b) =>
          /remind me later|not on this device|skip|not now/i.test(b.text),
        );
        if (later) {
          await SCb[later.sc].locator(`[data-icb="${later.j}"]`).click({ force: true });
          await fp.wait(3_000);
          continue;
        }
      }
      let onLogin = loginPage(fp.url(), 0, 0);
      for (const sc of SCb)
        if (
          await sc
            .locator("input[type=password]:visible, #enterEmailSubmitButton")
            .count()
            .catch(() => 0)
        )
          onLogin = true;
      const isFinal = (b) => !onLogin && finalButton(b.text, stepNo ? lastStep : null);
      const next =
        buttons.find(isFinal) ||
        buttons.find((b) =>
          /^(next|continue|save (and|&) continue|submit profile|update profile|submit|review)/i.test(
            b.text,
          ),
        );
      // Garmin, SimVentions, Peraton 12-03: the sign-in is a mailed link ("User account with <company>": Start Your Application); the text sits in the iframe
      if (
        !next &&
        /verify your email account/i.test(
          `${await page
            .locator("body")
            .innerText()
            .catch(() => "")} ${text}`,
        )
      ) {
        if (verified) human("icims: email verification required (the mailed link did not sign in)");
        // the tenant word: "careers-garmin.icims.com" → garmin (the mail comes from garmin+autoreply@talent.icims.com)
        const link = await applicant.mail
          .link({
            host: new URL(fp.url()).host.replace(/^[a-z]+-/, ""),
            subject: /user account with|verify|start your application/i,
            linkRe: /start your application|verif|confirm/i,
            waitMs: 180_000,
            sinceMs: started,
          })
          .catch(() => null);
        if (!link) human("icims: email verification required (no mail with the link)");
        verified = true;
        await fp.open(link, { allowWall: true });
        await fp.wait(5_000);
        continue;
      }
      // a step drawn seconds late, once per step: the universal-login callback /jobs/login?code= (SAS, Keysight, Blackhawk, FGF 12-03: Blackhawk's page was /candidate by the shot);
      // a "Portal Specific Forms" packet frame (GDMS 12-03: its form loaded 2 s before the stop)
      if (!buttons.length && !waited.has(sig)) {
        waited.add(sig);
        const at = fp.url();
        const drawn = async () =>
          (
            await Promise.all(
              scopes().map((f) =>
                f
                  .locator("button:visible, input[type=submit]:visible")
                  .count()
                  .catch(() => 0),
              ),
            )
          ).some(Boolean);
        for (let t = 0; t < 12 && fp.url() === at && !(await drawn()); t++) await fp.wait(2_000);
        continue;
      }
      if (!next)
        human(
          `no Next button on "${title || fp.url()}" (buttons: ${buttons
            .map((b) => b.text)
            .join(" / ")
            .slice(0, 200)})`,
        );
      // boxes drawn after the read (GDMS 75477 12-03: 0 read, Submit clicked on blank questions): read the step again, once
      if (
        !read &&
        !waited.has(`${sig}|boxes`) &&
        (
          await Promise.all(
            scopes().map((f) =>
              f
                .locator("input:visible, select:visible, textarea:visible")
                .count()
                .catch(() => 0),
            ),
          )
        ).some(Boolean)
      ) {
        waited.add(`${sig}|boxes`);
        continue;
      }
      if (isFinal(next)) {
        if (input.dryRun) {
          await input.judge?.(page);
          return { status: "filled", filled, screenshot: await shoot() };
        } // judge: tools/dry-check.mjs re-read
        await input.beforeSubmit?.(); // apply's submitting mark + lease check; a throw stops the send
        marked = true;
        tag = ""; // the final click: no stop after it says not sent
        await SCb[next.sc].locator(`[data-icb="${next.j}"]`).click();
        for (let t = 0; t < 20; t++) {
          await fp.wait(2_000);
          const b = await body();
          if (CONFIRMED.test(b)) {
            remember(host);
            return { status: "submitted", filled, screenshot: await shoot() };
          }
          const errs = await errors();
          if (errs.length) human(`icims review: ${errs.join("; ").slice(0, 250)}`);
        }
        human("icims: no confirmation after submit");
      }
      // Rivian 2026-12-02: the last questions step's button reads "Next" and sends. Past the profile, any click may send unless the page shows a later step
      const risky =
        !onLogin && ((!(stepNo && !lastStep) && mayClickSend(next.text)) || sends(next.text));
      if (risky && input.dryRun) {
        await input.judge?.(page);
        return { status: "filled", filled, screenshot: await shoot() };
      }
      if (risky) {
        await input.beforeSubmit?.();
        marked = true;
        tag = "";
      } // the mark before a click that may send; idempotent per attempt
      await SCb[next.sc].locator(`[data-icb="${next.j}"]`).click({ force: true });
      await fp.wait(3_000);
      if (risky && CONFIRMED.test(await body())) {
        remember(host);
        return { status: "submitted", filled, screenshot: await shoot() };
      }
      // Rambus 12-02: an invisible hCaptcha on the profile submit too, not only the email step: the harness's solver
      if (!risky) {
        const c = await fp.captcha().catch(() => null);
        if (c?.kind && c.solved === false) human(`captcha not solved (${c.reason ?? "unknown"})`);
        if (c?.kind) await fp.wait(3_000);
      }
      if (/profile/i.test(next.text)) remember(host); // the account exists from here
    }
    fp.human(`icims: no review step after 14 pages (${fp.url()})`);
  },
});

// site module (designs/2026-12-01-flow-compile.md "Site module contract"); hosts run on the lowercased link
export const site = "icims";
export const hosts = [/icims/];
export const reads = "flow"; // form behind an account, in an iframe: the flow reads each step
export const apply = icimsApply;
