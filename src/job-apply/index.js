// Job apply: one flow per applicant tracking system, answers from a bank of rules.
// Design: designs/2026-12-05-job-apply-pack.md. Site module: { site, hosts, reads, apply }.
import * as ashby from "./sites/ashby.js";
import * as greenhouse from "./sites/greenhouse.js";
import * as lever from "./sites/lever.js";

export {
  bankFrom,
  claims,
  clean,
  fitOption,
  loadAnswers,
  match,
  places,
  prefsOf,
  resolve,
  usOnly,
  withPrefs,
} from "./answers.js";
export { applyUrl, formApply } from "./form.js";
export { greenhouseApply } from "./sites/greenhouse.js";

const entry = (m) => ({ site: m.site, hosts: m.hosts, reads: m.reads, apply: m.apply });
/** Every site with a flow, in match order. */
export const SITES = [greenhouse, ashby, lever].map(entry);

/** The site a posting link belongs to, or null (no flow: use explore). */
export const siteOf = (link, sites = SITES) => {
  const l = String(link || "").toLowerCase();
  return sites.find((s) => s.hosts.some((h) => h.test(l))) ?? null;
};
