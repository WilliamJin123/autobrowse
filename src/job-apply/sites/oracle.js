// Oracle Recruiting Cloud (Candidate Experience) apply: <pod>.fa.<dc>.oraclecloud.com/hcmUI/CandidateExperience/<lang>/sites/<site>/job/<id>.
// Contract: designs/2026-12-01-flow-compile.md "Site module contract". reads "flow": each tenant draws its own form; read at fill time.
//
// Flow: job API (closed, US-only) → /apply/email: email, terms box (its Agree dialog), Next → an invisible hCaptcha (the
// harness solver) and, for an email the tenant knows, a 6-digit PIN by mail → /apply/section/<n>: blocks of .input-row,
// Next per section, Submit on the last. A known email also brings back its saved draft.
//
// Field kinds (2026-12: Citco, Navy Federal):
//   text, textarea     input / textarea, <label for=id>
//   select             cx-select: input[role=combobox]; options are #<id>-listbox [role=gridcell], drawn while open
//   search             a cx-select with no options until typed (address suggestions)
//   pills              ul[role=radiogroup] > button[role=radio]; the name in .cx-select-pill-name
//   radio, checkboxes  hidden inputs: click the <label for>
//   file               input[type=file]: Upload Resume, Upload Cover Letter
//   items              Add Education / Add Experience: an inline sub-form, saved by its own Add button
// Never filled: the honeypot box (honey-pot-*).
import { takeShot } from "../../browser/capture.js";
import { defineFlow } from "../../browser/flow-api.js";
import { clean, fitOption, match, usOnly } from "../answers.js";
import { applicantOf } from "../applicant.js";

const LINK =
  /^https?:\/\/([^/]+\.oraclecloud\.com)\/hcmui\/candidateexperience\/([a-z]{2}(?:-[a-z]{2})?)\/sites\/([^/?#]+)\/(?:job|requisitions\/preview)\/(\d+)/i;

/** The posting's parts from a job or preview link (any case, en or en-US); null when not one. */
export function parseLink(link) {
  const m = String(link || "").match(LINK);
  if (!m) return null;
  const [, host, lang, site, id] = m,
    base = `https://${host}/hcmUI/CandidateExperience/${lang}/sites/${site}`;
  return {
    host,
    site,
    id,
    job: `${base}/job/${id}`,
    apply: `${base}/job/${id}/apply/email`,
    api: `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${id}%22,siteNumber=${site}`,
  };
}

/** The job from the public API: "gone" (no items), { title, text }, or null (no answer). */
export async function jobInfo(p) {
  const j = await fetch(p.api, { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!j) return null;
  const it = j.items?.[0];
  if (!it) return "gone";
  const text = [
    it.ExternalDescriptionStr,
    it.ExternalResponsibilitiesStr,
    it.ExternalQualificationsStr,
    it.CorporateDescriptionStr,
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");
  return { title: it.Title || "", text };
}

/**
 * Label as the bank reads it. Sub-form dates are month and year boxes under one label ("Start Date" → "Start Date
 * Month"); an Experience entry takes the "Employment: " prefix (as Greenhouse's employment block); its employer is the
 * bank's company. An Education entry's level is this school's degree, not the highest one completed.
 */
export function bankLabel(f, item = "") {
  let label = clean(f.label);
  if (f.part) label = `${label} ${f.part}`;
  if (item === "Experience")
    return `Employment: ${label.replace(/^employer( name)?$/i, "Company Name")}`;
  if (item === "Education" && /^(education|degree) level$/i.test(label)) return "Degree level";
  return label;
}

/**
 * Every visible control under `root` (a CSS selector; the whole page when empty), outside the item sub-forms unless
 * `root` is one. Each control gets a data-ora tag to act on. Kinds: see the header.
 */
const READ = (root) => {
  const scope = root ? document.querySelector(root) : document;
  if (!scope) return [];
  const txt = (e) => (e?.innerText || e?.textContent || "").replace(/\s+/g, " ").trim();
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  let n = Number(document.body.dataset.oraN || 0);
  const tag = (e) => e.dataset.ora || (e.dataset.ora = String(++n));
  const SUB = "timeline-form-inline, .profile-item-content--form";
  const out = [];
  const labelOf = (row) =>
    txt(row.querySelector(".input-row__label [id^=labelText-], .input-row__label")) ||
    row.querySelector("[role=radiogroup]")?.getAttribute("aria-label") ||
    "";
  const reqOf = (row, els) =>
    !!row.querySelector(".input-row__label--required") ||
    els.some((e) => e.required || e.getAttribute("aria-required") === "true");
  for (const row of scope.querySelectorAll(".input-row")) {
    if (!vis(row) || (!root && row.closest(SUB))) continue;
    if (
      [...row.querySelectorAll(".input-row")].some(
        (r) => r !== row && r.querySelector("input, textarea, button[role=radio]"),
      )
    )
      continue; // a composite: its inner rows are read
    const label = labelOf(row);
    const pills = [...row.querySelectorAll("[role=radiogroup] button[role=radio]")];
    if (pills.length) {
      out.push({
        key: tag(row),
        kind: "pills",
        label,
        required:
          reqOf(row, []) ||
          row.querySelector("[role=radiogroup]")?.getAttribute("aria-required") === "true",
        options: pills.map((b) => txt(b.querySelector(".cx-select-pill-name") || b)),
        tags: pills.map(tag),
        value: txt(
          pills
            .find((b) => b.getAttribute("aria-checked") === "true")
            ?.querySelector(".cx-select-pill-name"),
        ),
      });
      continue;
    }
    const boxes = [...row.querySelectorAll("input[type=checkbox], input[type=radio]")];
    if (boxes.length) {
      const opt = (b) =>
        txt(document.querySelector(`label[for="${CSS.escape(b.id)}"]`)) || txt(b.closest("label"));
      const options = boxes.map(opt);
      const radio = boxes[0].type === "radio";
      // a lone box with no row label is its own question ("I agree to receive marketing communications")
      out.push({
        key: tag(row),
        kind: radio ? "radio" : "checkboxes",
        label: label || options[0] || "",
        required: reqOf(row, boxes),
        options,
        tags: boxes.map((b) => {
          const l =
            document.querySelector(`label[for="${CSS.escape(b.id)}"]`) || b.closest("label") || b;
          return tag(l);
        }),
        checked: boxes.map((b) => b.checked),
        value: boxes
          .filter((b) => b.checked)
          .map(opt)
          .join("; "),
      });
      continue;
    }
    for (const e of row.querySelectorAll("input, textarea")) {
      if (
        ["hidden", "file", "button", "submit"].includes(e.type) ||
        /^honey-pot/.test(e.id) ||
        !vis(e)
      )
        continue;
      if (
        e.getAttribute("aria-hidden") === "true" ||
        e.classList.contains("input-row__control--helper")
      )
        continue; // autoheight mirror textarea
      const combo = e.getAttribute("role") === "combobox";
      const part = /^month-/.test(e.id) ? "Month" : /^year-/.test(e.id) ? "Year" : "";
      // the phone row: a dial-code picker beside the number
      const own = combo && row.querySelector("input[type=tel]") ? "Phone country code" : label;
      // the number box beside a dial picker: its code ("+1") is read at fill time, after the picker is set
      const dial =
        !combo && e.type === "tel" && row.querySelector("input[role=combobox]")
          ? tag(row.querySelector("input[role=combobox]"))
          : "";
      out.push({
        key: tag(e),
        id: e.id,
        kind: combo ? "select" : e.tagName === "TEXTAREA" ? "textarea" : "text",
        type: e.type,
        label: own,
        part,
        dial,
        required: reqOf(row, [e]),
        options: [],
        value: e.value || "",
      });
    }
  }
  for (const e of scope.querySelectorAll("input[type=file]")) {
    if (!root && e.closest(SUB)) continue;
    const l = document.querySelector(`label[for="${CSS.escape(e.id)}"]`);
    if (l && !vis(l) && !vis(e.closest(".file-upload-wrapper__section, .apply-flow-block") || l))
      continue;
    out.push({
      key: tag(e),
      id: e.id,
      kind: "file",
      label: txt(l) || e.getAttribute("aria-label") || "Upload",
      required: e.getAttribute("aria-required") === "true",
      options: [],
      value: "",
    });
  }
  document.body.dataset.oraN = String(n);
  return out;
};

const at = (key) => ({ css: `[data-ora="${key}"]` });
// list reads start from the tagged input: never trust a list id to be unique. Kinds: a grid of gridcells (Citco), a listbox of
// options (Navy Federal), a multi-select listbox ("How did you hear about us?", Navy Federal): its box stays empty, the pick is aria-selected
const optionsOf = (fp, f) =>
  fp.page.evaluate((k) => {
    const g = document
      .querySelector(`[data-ora="${k}"]`)
      ?.closest(".cx-select-container, .cx-multi-select-container")
      ?.querySelector("[role=grid], [role=listbox]");
    return g
      ? [...g.querySelectorAll("[role=gridcell], [role=option]")]
          .map((o) => (o.innerText || "").replace(/\s+/g, " ").trim())
          .filter(Boolean)
      : [];
  }, f.key);
const listOpen = (fp, f) =>
  fp.page.evaluate((k) => {
    const g = document
      .querySelector(`[data-ora="${k}"]`)
      ?.closest(".cx-select-container, .cx-multi-select-container")
      ?.querySelector("[role=grid], [role=listbox]");
    return !!g && g.getBoundingClientRect().height > 0;
  }, f.key);
const valueOf = (fp, key) =>
  fp.page.evaluate((k) => document.querySelector(`[data-ora="${k}"]`)?.value ?? "", key);

/** Visible field errors and the page's error banner. */
const errorsOn = (fp) =>
  fp.page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "[id$=-error], .input-row__error, .apply-flow-block__error, .notifications__item--error",
      ),
    ]
      .filter((e) => e.getBoundingClientRect().width > 0)
      .map((e) => (e.innerText || "").replace(/\s+/g, " ").trim())
      .filter(Boolean),
  );

/** The bank's "+1 555..." in a number box beside a dial picker: the picker holds the code, the box takes the rest. */
export const national = (v, code) => {
  const c = (String(code).match(/\+\d+/) || ["+1"])[0];
  const t = String(v).trim();
  return t.replace(/\s+/g, "").startsWith(c)
    ? t
        .replace(/\s+/g, "")
        .slice(c.length)
        .replace(/^[-.)\s]+/, "")
    : t;
};

/** A box's label can open its terms ("Marketing Communications": Agree / Close): the tick is the bank's Yes, so Agree. */
async function agreeDialog(fp) {
  const b = await fp.page.evaluate(() => {
    const b = [...document.querySelectorAll("[role=dialog] button")].find(
      (b) =>
        b.getBoundingClientRect().width > 0 && /^(agree|accept|i agree)$/i.test(b.innerText.trim()),
    );
    if (b) b.dataset.oraAgree = "1";
    return !!b;
  });
  if (b) {
    await fp.act({ kind: "click" }, { css: "[data-ora-agree]" }, { goal: "agree to the terms" });
    await fp.wait(800);
    await fp.page.evaluate(() =>
      document.querySelectorAll("[data-ora-agree]").forEach((e) => delete e.dataset.oraAgree),
    );
  }
  return b;
}

/** A cx-select's options: its toggle opens the list, a second press closes it (a read, so a raw click; Escape could cancel a sub-form). */
async function readOptions(fp, f) {
  const open = () =>
    fp.page.evaluate(
      (k) => document.querySelector(`[data-ora="${k}"]`)?.getAttribute("aria-expanded") === "true",
      f.key,
    );
  const toggle = async () => {
    const has = await fp.page.evaluate((k) => {
      const t = document
        .querySelector(`[data-ora="${k}"]`)
        ?.closest(".cx-select-container, .cx-multi-select-container")
        ?.querySelector("[id$=-toggle-button]");
      if (t) t.dataset.oraTog = k;
      return !!t;
    }, f.key);
    const sel = has ? `[data-ora-tog="${f.key}"]` : at(f.key).css;
    // a sticky header can cover the box: then a DOM click
    await fp.page
      .locator(sel)
      .first()
      .click({ timeout: 3_000 })
      .catch(() =>
        fp.page.evaluate((q) => document.querySelector(q)?.click(), sel).catch(() => {}),
      );
  };
  if (!(await open())) await toggle();
  let opts = [];
  for (let t = 0; t < 2_500 && !opts.length; t += 250) {
    await fp.wait(250);
    opts = await optionsOf(fp, f);
  }
  // the toggle opened nothing (GM Financial Degree): the box itself, then ArrowDown
  if (!opts.length && !(await open())) {
    await fp.page
      .locator(at(f.key).css)
      .first()
      .click({ timeout: 3_000 })
      .catch(() => {});
    await fp.page.keyboard.press("ArrowDown").catch(() => {});
    for (let t = 0; t < 2_500 && !opts.length; t += 250) {
      await fp.wait(250);
      opts = await optionsOf(fp, f);
    }
  }
  if (!opts.length && process.env.ORACLE_DEBUG)
    console.error(
      `oracle: no list for "${f.label}":`,
      await fp.page.evaluate(
        (k) =>
          (
            document
              .querySelector(`[data-ora="${k}"]`)
              ?.closest(".cx-select-container, .cx-multi-select-container")?.outerHTML || ""
          )
            .replace(/\s+/g, " ")
            .slice(0, 3000),
        f.key,
      ),
    );
  if (await open()) await toggle();
  await fp.wait(200);
  return opts;
}

/** A multi-select stays open after a pick: its toggle closes it. */
const closeMulti = (fp, f) =>
  fp.page.evaluate((k) => {
    const t = document
      .querySelector(`[data-ora="${k}"]`)
      ?.closest(".cx-multi-select-container")
      ?.querySelector("[id$=-toggle-button]");
    if (t?.getAttribute("aria-expanded") === "true") t.click();
  }, f.key);

/** Click one cx-select option; the box then shows it. */
async function choose(fp, f, option) {
  for (let i = 0; i < 2; i++) {
    if (!(await listOpen(fp, f))) {
      await fp.act({ kind: "click" }, at(f.key), { goal: `open "${f.label}"` });
      await fp.wait(400);
    }
    const found = await fp.page.evaluate(
      ([k, want]) => {
        document.querySelectorAll("[data-ora-opt]").forEach((o) => delete o.dataset.oraOpt);
        const g = document
          .querySelector(`[data-ora="${k}"]`)
          ?.closest(".cx-select-container, .cx-multi-select-container")
          ?.querySelector("[role=grid], [role=listbox]");
        const o =
          g &&
          [...g.querySelectorAll("[role=gridcell], [role=option]")].find(
            (c) => (c.innerText || "").replace(/\s+/g, " ").trim() === want,
          );
        if (o) o.dataset.oraOpt = "1";
        return o
          ? o.closest(".cx-multi-select-container") && o.getAttribute("aria-selected") === "true"
            ? "picked"
            : "found"
          : "";
      },
      [f.key, option],
    );
    if (found === "picked") {
      // a second click would unpick it (a saved draft holds it)
      await closeMulti(fp, f);
      return;
    }
    const ok =
      !!found &&
      (await fp
        .act(
          { kind: "click" },
          { css: "[data-ora-opt]" },
          { goal: `choose "${option}" for "${f.label}"`, repair: false },
        )
        .then(
          () => true,
          () => false,
        ));
    await fp.wait(300);
    if (
      ok &&
      (await fp.page.evaluate(() =>
        document
          .querySelector("[data-ora-opt]")
          ?.closest(".cx-multi-select-container")
          ?.querySelector("[data-ora-opt][aria-selected=true]")
          ? 1
          : 0,
      ))
    ) {
      await closeMulti(fp, f);
      return;
    }
    // the box can show a short form: "+1" for "+1 (Canada)", "M5V 2T6" for "M5V 2T6, Toronto, ON"
    const v = (await valueOf(fp, f.key)).trim();
    if (
      ok &&
      v &&
      (v === option || (option.startsWith(v) && /^[\s,(]/.test(option.slice(v.length))))
    )
      return;
  }
  fp.human(`"${option}" did not stay chosen in "${f.label}"`);
}

/** A cx-select with no list until typed: type, then take the closest option; a box that keeps free text keeps the typed text. */
async function search(fp, f, answer) {
  let opts = [],
    typed = answer;
  // the full answer can filter to nothing ("Bachelor's Degree" vs "Bachelors"): then its first word
  for (typed of [...new Set([answer, answer.split(/[\s']/)[0]])]) {
    await fp.act({ kind: "fill", value: typed }, at(f.key), { goal: `type "${f.label}"` });
    let last = "";
    for (let t = 0; t < 4_000; t += 400) {
      await fp.wait(400);
      opts = await optionsOf(fp, f);
      if (opts.length && opts.join("\n") === last) break;
      last = opts.join("\n");
    }
    if (opts.length) break;
  }
  const want = opts.length
    ? (fitOption(answer, opts) ??
      opts.find((o) => o.toLowerCase().startsWith(answer.toLowerCase())))
    : null;
  if (want) {
    await choose(fp, f, want);
    return want;
  }
  // a free-text box keeps the whole answer
  if (typed !== answer)
    await fp.act({ kind: "fill", value: answer }, at(f.key), { goal: `type "${f.label}"` });
  await fp.page.keyboard.press("Escape").catch(() => {});
  await fp.page.keyboard.press("Tab").catch(() => {});
  await fp.wait(300);
  return (await valueOf(fp, f.key)).trim() || null;
}

/** Fill one matched field by kind. Returns the answer as set (a search may take the list's wording). */
async function fill(fp, f, input) {
  const a = f.answer;
  if (f.kind === "file") {
    const file = a.startsWith("FILE:") ? [].concat(input.files?.[a.slice(5)] ?? [])[0] : null;
    if (!file) {
      if (f.required) fp.human(`no file for "${f.label}" (${a})`);
      return null;
    }
    // the résumé-parse import fills the form with its own guesses; optional, so the bank's answers stay the only source
    const parse = /import (your )?profile/i.test(f.label);
    if (parse && !f.required) return null;
    const name = file.split("/").pop();
    if ((await fp.text()).includes(name)) return a; // a saved draft already holds it
    await fp.act({ kind: "upload", files: [file] }, at(f.key), { goal: `attach ${a.slice(5)}` });
    for (let t = 0; t < 45_000; t += 1_000) {
      await fp.wait(1_000);
      const tx = await fp.text();
      if (tx.includes(name) || (parse && /profile successfully imported/i.test(tx))) return a;
    }
    fp.human(`the upload of ${name} for "${f.label}" did not finish`);
  }
  if (f.kind === "text" || f.kind === "textarea") {
    if (a.startsWith("FILE:")) return null;
    let v =
      a === "TODAY" || /^(today.s )?date:?$|signature date|date signed/i.test(f.label)
        ? today()
        : a;
    if (f.dial)
      v = national(
        v,
        await fp.page.evaluate(
          (k) => document.querySelector(`[data-ora="${k}"]`)?.value || "",
          f.dial,
        ),
      );
    if (f.value.trim() === v) return v;
    await fp.act({ kind: "fill", value: v }, at(f.key), { goal: `fill "${f.label}"` });
    return v;
  }
  if (f.kind === "select") {
    if (f.value.trim() === a) return a;
    await choose(fp, f, a);
    return a;
  }
  if (f.kind === "search") return search(fp, f, a);
  if (f.kind === "pills") {
    if (f.value === a) return a;
    const i = f.options.indexOf(a);
    if (i < 0) fp.human(`no option "${a}" in "${f.label}"`);
    // a re-render (an earlier answer redraws the block) can drop the click and the tags: find the pill again by its group's label
    const pill = () =>
      fp.page.evaluate(
        ([k, label, a]) => {
          const n = (s) =>
            String(s || "")
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase();
          const key = n(label).slice(0, 60);
          const group =
            document.querySelector(`[data-ora="${k}"]`)?.closest("[role=radiogroup]") ||
            [...document.querySelectorAll("[role=radiogroup]")].find((g) =>
              n(g.getAttribute("aria-label") || g.closest(".input-row")?.innerText).includes(key),
            );
          const b =
            group &&
            [...group.querySelectorAll("button[role=radio]")].find((b) => n(b.innerText) === n(a));
          if (!b) return "";
          document.querySelectorAll("[data-ora-pill]").forEach((e) => delete e.dataset.oraPill);
          b.dataset.oraPill = "1";
          return b.getAttribute("aria-checked") === "true" ? "on" : "off";
        },
        [f.tags[i], f.label, a],
      );
    await fp.act({ kind: "click" }, at(f.tags[i]), { goal: `pick "${a}" for "${f.label}"` });
    for (let t = 0; t < 3; t++) {
      await fp.wait(500);
      const st = await pill();
      if (st === "on") return a;
      if (st === "off")
        await fp.act(
          { kind: "click" },
          { css: "[data-ora-pill]" },
          { goal: `pick "${a}" for "${f.label}" again` },
        );
    }
    fp.human(`"${a}" did not stay picked in "${f.label}"`);
  }
  if (f.kind === "radio" || f.kind === "checkboxes") {
    const want = f.kind === "radio" ? [a] : a.split(/\s*;\s*/).filter(Boolean);
    for (const [i, o] of f.options.entries()) {
      const on = want.includes(o) || (f.options.length === 1 && /^yes$/i.test(a)); // a lone box: "Yes" ticks it
      if (on === f.checked[i] || (f.kind === "radio" && !on)) continue;
      await fp.act({ kind: "click" }, at(f.tags[i]), { goal: `${on ? "tick" : "untick"} "${o}"` });
      await fp.wait(400);
      if (on) await agreeDialog(fp);
    }
    if (want.some((w) => !f.options.includes(w)) && !(f.options.length === 1 && /^yes$/i.test(a)))
      fp.human(`no box "${want.find((w) => !f.options.includes(w))}" in "${f.label}"`);
    return a;
  }
  return null;
}

const today = () => {
  const d = new Date();
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
};

/**
 * Read, match and fill every control under `root` in passes: an answer can show more fields (a "Yes" pill opens its
 * follow-up, a country redraws the address). A required field with no answer stops the row ("no answer for").
 */
async function fillAll(fp, input, { root = "", item = "", done = new Set(), filled = [] } = {}) {
  const ask = (open) =>
    fp.human(
      `no answer for ${open.map((f) => `"${clean(f.label)}${f.options?.length ? ` [${f.options.join(" / ")}]` : ""}"`).join(", ")}`,
    );
  let open = [];
  for (let pass = 0; pass < 5; pass++) {
    const raw = (await fp.page.evaluate(READ, root)).filter((f) => !done.has(f.key));
    open = [];
    if (!raw.length) break;
    for (const f of raw) {
      f.label = bankLabel(f, item);
      if (f.kind !== "select") continue;
      f.options = await readOptions(fp, f);
      if (!f.options.length) f.kind = "search";
    }
    const { filled: hits } = match(raw, input.answers, input.region);
    // a long list (schools) shows only its first page: no hit there → type the bank's answer and take the filtered option
    const got = new Set(hits.map((h) => h.key));
    const long = raw
      .filter((f) => f.kind === "select" && f.options.length >= 20 && !got.has(f.key))
      .map((f) => ({ ...f, kind: "search", options: [] }));
    if (long.length) hits.push(...match(long, input.answers, input.region).filled);
    // an optional list the bank has a rule for but no option fits stays blank: tell the dry-check judge (it cannot read the list)
    const fit = new Set(hits.map((h) => h.key));
    if (process.env.ORACLE_DEBUG)
      for (const f of raw)
        console.error(
          `oracle: field "${f.label}" ${f.kind} req=${f.required} opts=${f.options?.length} hit=${fit.has(f.key)} value="${f.value}"`,
        );
    for (const f of raw)
      if (
        f.kind === "select" &&
        f.options.length &&
        !f.required &&
        !fit.has(f.key) &&
        input.answers.some((a) => a.approved !== "no" && a.re.test(clean(f.label)))
      )
        (fp.page.leftBlank ??= new Set()).add(clean(f.label));
    // a required field the bank leaves open stops the row, unless the page already holds a value (the email box, a saved draft)
    const hit = new Set(hits.map((h) => h.key));
    open = raw.filter(
      (f) => f.required && !hit.has(f.key) && !f.value && !(f.checked || []).some(Boolean),
    );
    // a fill in this pass can redraw them (Country → the City, State and ZIP lists): they are read again next pass
    if (open.length && !hits.length) ask(open);
    const later = new Set(open.map((f) => f.key));
    for (const f of raw) if (!later.has(f.key)) done.add(f.key);
    for (const f of hits) {
      // an earlier answer redrew this part of the form (the country redraws the address): the next pass reads the new one
      if (!(await fp.page.locator(at(f.key).css).count())) {
        done.delete(f.key);
        continue;
      }
      const got = await fill(fp, f, input);
      if (got === null) {
        if (f.required && f.kind === "search")
          fp.human(`no option for "${f.answer}" in "${f.label}"`);
        if (!f.required && f.kind === "search")
          (fp.page.leftBlank ??= new Set()).add(clean(f.label)); // typed, no option came up
        continue;
      }
      filled.push({ label: f.label, answer: got });
      await fp.wait(150);
    }
    await fp.wait(600);
  }
  if (open.length) ask(open);
  return filled;
}

/** Tiles of saved Education / Experience entries; incomplete ones (a draft's leftovers) are removed: they block the send. */
async function dropInvalid(fp) {
  for (let i = 0; i < 6; i++) {
    const k = await fp.page.evaluate(() => {
      const t = document.querySelector("[data-profile-item-invalid=true]");
      const b = t?.querySelector("[class*=delete-icon], button[aria-label=Remove]");
      return b ? ((b.dataset.oraDel = "1"), "1") : "";
    });
    if (!k) return;
    // the tile shows its Delete icon on hover only
    await fp.page
      .locator("[data-ora-del]")
      .first()
      .evaluate((b) =>
        b
          .closest("article")
          ?.querySelector("[data-profile-item-tile]")
          ?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })),
      )
      .catch(() => {});
    await fp.page
      .locator("[data-ora-del]")
      .first()
      .evaluate((b) => b.closest("article")?.scrollIntoView({ block: "center" }))
      .catch(() => {});
    await fp.page
      .locator("[data-ora-del]")
      .first()
      .hover({ force: true, timeout: 3_000 })
      .catch(() => {});
    await fp.wait(300);
    if (!(await fp.page.locator("[data-ora-del]").first().isVisible()))
      await fp.page.evaluate(() => document.querySelector("[data-ora-del]")?.click());
    else
      await fp.act(
        { kind: "click" },
        { css: "[data-ora-del]" },
        { goal: "remove an incomplete entry" },
      );
    await fp.wait(1_000);
    // a confirm dialog: Delete / Yes
    const yes = await fp.page.evaluate(() => {
      const b = [
        ...document.querySelectorAll("[role=dialog] button, [role=alertdialog] button"),
      ].find(
        (b) =>
          b.getBoundingClientRect().width > 0 &&
          /^(delete|yes|remove|ok)$/i.test(b.innerText.trim()),
      );
      if (b) b.dataset.oraYes = "1";
      return !!b;
    });
    if (yes) {
      await fp.act({ kind: "click" }, { css: "[data-ora-yes]" }, { goal: "confirm the removal" });
      await fp.wait(1_000);
    }
    await fp.page.evaluate(() =>
      document.querySelectorAll("[data-ora-del], [data-ora-yes]").forEach((e) => {
        delete e.dataset.oraDel;
        delete e.dataset.oraYes;
      }),
    );
  }
}

/**
 * One Education or Experience entry from the bank, when the page offers it and none names the same school or employer.
 * A sub-form the bank cannot finish is cancelled, not guessed.
 */
async function addItem(fp, input, item, filled) {
  const name = match(
    [
      {
        label: item === "Education" ? "School Name" : "Employment: Company Name",
        kind: "text",
        options: [],
      },
    ],
    input.answers,
    input.region,
  ).filled[0]?.answer;
  if (!name) return;
  const opener = await fp.page.evaluate(
    ([item, name]) => {
      const vis = (e) => e.getBoundingClientRect().width > 0;
      const tiles = [
        ...document.querySelectorAll(
          ".beautiful-timeline-item, .apply-flow-profile-item-tile, .profile-item-tile",
        ),
      ]
        .map((t) => t.innerText)
        .join("\n")
        .toLowerCase();
      if (tiles.includes(name.toLowerCase())) return "";
      const b = [...document.querySelectorAll("button")].find(
        (b) =>
          vis(b) &&
          b.innerText.trim().toLowerCase() === `add ${item.toLowerCase()}` &&
          !b.closest("timeline-form-inline, .profile-item-content--form"),
      );
      if (!b) return "";
      b.dataset.oraAdd = item;
      return item;
    },
    [item, name],
  );
  if (!opener) return;
  await fp.act(
    { kind: "click" },
    { css: `[data-ora-add="${item}"]` },
    { goal: `add ${item.toLowerCase()}` },
  );
  let form = "";
  // TI (edbz) draws the inline form late: the region sits empty past 5 s
  for (let t = 0; t < 15_000 && !form; t += 250) {
    await fp.wait(250);
    form = await fp.page.evaluate(() => {
      const f = [
        ...document.querySelectorAll("timeline-form-inline, .profile-item-content--form"),
      ].find((x) => x.getBoundingClientRect().height > 0 && x.querySelector("input, textarea"));
      if (!f) return "";
      f.dataset.oraForm = "1";
      return "[data-ora-form]";
    });
  }
  if (!form) fp.human(`the ${item} form did not open`);
  const button = (re) =>
    fp.page.evaluate(
      ([re, item]) => {
        const f = document.querySelector("[data-ora-form]"),
          block = f?.closest(".apply-flow-block") || f;
        const b = [...(block?.querySelectorAll("button") || [])].find(
          (b) =>
            b.getBoundingClientRect().width > 0 &&
            new RegExp(re, "i").test(b.innerText.trim()) &&
            b.dataset.oraAdd !== item,
        );
        if (b) b.dataset.oraBtn = re;
        return !!b;
      },
      [re.source, item],
    );
  const mine = [];
  try {
    await fillAll(fp, input, { root: form, item, filled: mine });
  } catch (e) {
    if (!/\bno answer for /.test(e.message || "")) throw e;
    if (await button(/^cancel$/))
      await fp.act(
        { kind: "click" },
        { css: "[data-ora-btn]" },
        { goal: `cancel the ${item.toLowerCase()} entry` },
      );
    await fp.page.evaluate(() =>
      document.querySelectorAll("[data-ora-btn], [data-ora-form]").forEach((e) => {
        delete e.dataset.oraBtn;
        delete e.dataset.oraForm;
      }),
    );
    return;
  }
  const SAVE = new RegExp(`^(add|save) ${item}$|^save$|^done$`);
  if (!(await button(SAVE))) fp.human(`no save button in the ${item} form`);
  await fp.act(
    { kind: "click" },
    { css: "[data-ora-btn]" },
    { goal: `save the ${item.toLowerCase()} entry` },
  );
  for (let t = 0; t < 6_000; t += 500) {
    await fp.wait(500);
    const open = await fp.page.evaluate(() => {
      const f = document.querySelector("[data-ora-form]");
      return !!f && f.getBoundingClientRect().height > 0 && !!f.querySelector("input, textarea");
    });
    if (!open) {
      filled.push(
        ...mine.map((m) => ({ ...m, label: `${item}: ${m.label.replace(/^Employment: /, "")}` })),
      );
      return;
    }
  }
  fp.human(
    `the ${item} entry did not save: ${(await errorsOn(fp)).slice(0, 3).join("; ") || "no error shown"}`,
  );
}

/** The pagination button named `re` (Next, Submit), tagged; false when the page has none. */
const pager = (fp, re) =>
  fp.page.evaluate((src) => {
    document.querySelectorAll("[data-ora-pager]").forEach((e) => delete e.dataset.oraPager);
    // an icon-only arrow (easy-apply email page) names itself in aria-label
    const name = (b) =>
      b.innerText.trim() || (b.getAttribute("aria-label") || b.title || "").trim();
    const ok = (b) => b.getBoundingClientRect().width > 0 && new RegExp(src, "i").test(name(b));
    const b =
      [
        ...document.querySelectorAll(
          "button.apply-flow-pagination__button, .apply-flow-pagination button",
        ),
      ].find(ok) ||
      [...document.querySelectorAll("main button[aria-label], form button[aria-label]")].find(
        (b) => !b.innerText.trim() && ok(b),
      );
    if (b) b.dataset.oraPager = "1";
    return !!b;
  }, re.source);

/** The email page: email, terms, Next; then the captcha and PIN until the first section shows. */
async function enter(fp, input, company, tenant) {
  const applicant = applicantOf(fp, input),
    EMAIL = applicant.email;
  const pinCode = (c, since, o) => applicant.mail.code(c, since, o);
  const page = fp.page;
  if (await fp.has({ css: "button.cookie-consent__button" }, 4_000))
    await fp
      .act(
        { kind: "click" },
        { css: "button.cookie-consent__button" },
        { goal: "close the cookie notice" },
      )
      .catch(() => {});
  if (!(await fp.has({ css: "input[name=primary-email]" }, 20_000))) {
    if (/\/apply\/section\//.test(fp.url())) return; // the session still holds the candidate
    fp.human(
      /no longer (available|accepting)|job (is )?(closed|expired)|not found/i.test(await fp.text())
        ? "posting closed"
        : `no email box at ${fp.url()}`,
    );
  }
  // a tenant's own cookie modal over the form (TI: Tealium "Agree and proceed")
  const agree = await page.evaluate(() => {
    const b = [...document.querySelectorAll("a, button")].find(
      (b) =>
        b.getBoundingClientRect().width > 0 &&
        /^(agree and proceed|accept all( cookies)?|accept cookies)$/i.test(b.innerText.trim()),
    );
    if (b) b.dataset.oraAgree = "1";
    return !!b;
  });
  if (agree)
    await fp.act(
      { kind: "click" },
      { css: "[data-ora-agree]" },
      { goal: "accept the cookie notice" },
    );
  await fp.act(
    { kind: "fill", value: EMAIL },
    { css: "input[name=primary-email]" },
    { goal: "type the email" },
  );
  const terms = await page.evaluate(() => {
    const c = document.getElementById("legal-disclaimer-checkbox");
    return c
      ? {
          checked: c.checked,
          text: (document.querySelector("label[for=legal-disclaimer-checkbox]")?.innerText || "")
            .replace(/\s+/g, " ")
            .trim(),
        }
      : null;
  });
  if (terms && !terms.checked) {
    // the bank decides the box, as any consent (rule: "terms" → Yes)
    const ok = match(
      [{ label: terms.text, kind: "checkboxes", options: [terms.text], required: true }],
      input.answers,
      input.region,
    ).filled[0];
    if (!ok) fp.human(`no answer for "${terms.text.slice(0, 120)}"`);
    for (
      let i = 0;
      i < 2 &&
      !(await page.evaluate(() => document.getElementById("legal-disclaimer-checkbox")?.checked));
      i++
    ) {
      await fp.act(
        { kind: "click" },
        { css: i ? ".apply-flow-input-checkbox__button" : "label[for=legal-disclaimer-checkbox]" },
        { goal: "tick the terms box" },
      );
      await fp.wait(1_000);
      // the label opens the terms; its Agree button ticks the box
      await agreeDialog(fp);
    }
    if (!(await page.evaluate(() => document.getElementById("legal-disclaimer-checkbox")?.checked)))
      fp.human("the terms box did not stay ticked");
  }
  if ((await page.inputValue("input[name=primary-email]").catch(() => "")) !== EMAIL)
    await fp.act(
      { kind: "fill", value: EMAIL },
      { css: "input[name=primary-email]" },
      { goal: "type the email again" },
    );
  const since = Date.now() - 30_000;
  if (!(await pager(fp, /^next$/))) fp.human("no Next button on the email page");
  await fp.act(
    { kind: "click" },
    { css: "[data-ora-pager]" },
    { goal: "go on from the email page" },
  );
  let pinTried = false,
    solved = 0;
  for (let t = 0; t < 120_000; t += 1_500) {
    await fp.wait(1_500);
    if (
      /apply\/section\//.test(fp.url()) &&
      (await fp.has({ css: ".apply-flow-block, .input-row" }, 3_000))
    )
      return;
    // lockout page after too many PINs: no PIN box, only Continue (Vertiv 12-05)
    if (/maximum number of attempts|too many attempts/i.test(await fp.text()))
      fp.human("PIN locked: too many attempts, try again in 30 min");
    // easy-apply (DTCC): "Let's make this quick" offers a résumé parse; the "manually" link opens the plain form
    const manual = await page.evaluate(() => {
      const a = [...document.querySelectorAll("main a, main button")].find(
        (a) => a.getBoundingClientRect().width > 0 && /^manually$/i.test(a.innerText.trim()),
      );
      if (a) a.dataset.oraManual = "1";
      return !!a;
    });
    if (manual) {
      await fp.act(
        { kind: "click" },
        { css: "[data-ora-manual]" },
        { goal: "fill the form manually" },
      );
      continue;
    }
    if (
      /\/easy-apply\/?(\?|$)/.test(fp.url()) &&
      (await fp.has({ css: ".apply-flow-block .input-row" }, 1_500))
    )
      return;
    if (
      await page
        .locator("#pin-code-1")
        .isVisible()
        .catch(() => false)
    ) {
      if (pinTried) {
        const err = (await errorsOn(fp))
          .concat(
            await page.evaluate(
              () => (document.body.innerText.match(/the code isn.t valid[^\n]*/i) || [""])[0],
            ),
          )
          .filter(Boolean);
        if (err.length) fp.human(`the PIN was refused: ${err[0]}`);
        continue;
      }
      pinTried = true;
      let code = await pinCode(company, since, { tenant });
      if (!code) {
        // the first mail can fail to come (Vertiv 12-04): ask once for a new one
        const again = Date.now();
        const resend = await page.evaluate(() => {
          const b = [...document.querySelectorAll("a, button")].find(
            (b) =>
              b.getBoundingClientRect().width > 0 && /^send new code$/i.test(b.innerText.trim()),
          );
          if (b) b.dataset.oraResend = "1";
          return !!b;
        });
        if (resend) {
          await fp.act(
            { kind: "click" },
            { css: "[data-ora-resend]" },
            { goal: "ask for a new PIN" },
          );
          code = await pinCode(company, again - 30_000, { tenant });
        }
      }
      if (!code) fp.human("asks for the email PIN (none found in the inbox)");
      await fp.act({ kind: "click" }, { css: "#pin-code-1" }, { goal: "focus the PIN box" });
      await page.keyboard.type(code, { delay: 140 }); // the boxes move focus one digit at a time
      await fp.wait(400);
      const typed = await page.evaluate(() =>
        [1, 2, 3, 4, 5, 6]
          .map((i) => document.getElementById(`pin-code-${i}`)?.value || "")
          .join(""),
      );
      if (typed !== code) fp.human(`the PIN boxes hold "${typed}", not the code`);
      const vb = await page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find(
          (b) => b.getBoundingClientRect().width > 0 && /^verify$/i.test(b.innerText.trim()),
        );
        if (b) b.dataset.oraVerify = "1";
        return !!b;
      });
      if (!vb) fp.human("no Verify button on the PIN page");
      await fp.act({ kind: "click" }, { css: "[data-ora-verify]" }, { goal: "verify the PIN" });
      continue;
    }
    // the invisible hCaptcha shows its challenge after Next (Navy Federal)
    const challenge = await page
      .locator('iframe[src*="hcaptcha"][src*="frame=challenge"]')
      .isVisible()
      .catch(() => false);
    if (challenge && solved < 3) {
      solved++;
      const c = await fp.captcha();
      if (c && c.solved === false) fp.human(`captcha not solved (${c.reason ?? "unknown"})`);
      continue;
    }
    const errs = await errorsOn(fp);
    if (errs.length && t > 6_000)
      fp.human(`the email page refused it: ${errs.slice(0, 2).join("; ")}`);
  }
  fp.human("the email page did not go on in 120 s");
}

export const oracleApply = defineFlow({
  site: "oracle",
  name: "oracle-apply",
  /**
   * input: { link | url, row, answers, region, files, dryRun, judge, beforeSubmit, screenshot }
   * out:   { status: "submitted" | "filled", filled: [{label, answer}] }
   */
  async run(fp, input) {
    const p = parseLink(input.link || input.url);
    if (!p) fp.human(`not an Oracle job link: ${input.link || input.url}`);
    const job = await jobInfo(p);
    if (job === "gone") fp.human("posting closed (Oracle job API: no such requisition)");
    const us = usOnly(job?.text);
    if (us && !input.answers.prefs?.usStatus)
      fp.human(`US citizen or green card required: "${us.slice(0, 120)}"`);
    const company = input.row?.Company || input.row?.company || p.host.split(".")[0];

    await fp.open(p.apply);
    await enter(fp, input, company, p.host.split(".")[0]);

    const filled = [],
      done = new Set();
    const shoot = async () => {
      if (input.screenshot)
        await takeShot(fp.page, { path: input.screenshot, fullPage: !input.film }).catch(() => {});
      return input.screenshot;
    };
    for (let section = 1; section <= 10; section++) {
      await fp.wait(1_500);
      await dropInvalid(fp);
      await addItem(fp, input, "Education", filled);
      await addItem(fp, input, "Experience", filled);
      await fillAll(fp, input, { done, filled });
      const next = await pager(fp, /^next$/);
      if (input.dryRun) await input.judge?.(fp.page); // tools/dry-check.mjs re-read, each section
      if (next) {
        const was = fp.url();
        await fp.act(
          { kind: "click" },
          { css: "[data-ora-pager]" },
          { goal: "go to the next section" },
        );
        let moved = false;
        for (let t = 0; t < 20_000 && !moved; t += 1_000) {
          await fp.wait(1_000);
          moved = fp.url() !== was;
        }
        if (!moved)
          fp.human(
            `the section did not go on: ${(await errorsOn(fp)).slice(0, 3).join("; ") || "no error shown"}`,
          );
        continue;
      }
      if (!(await pager(fp, /^submit$/))) fp.human(`no Next or Submit button at ${fp.url()}`);
      if (input.dryRun) return { status: "filled", filled, screenshot: await shoot() };

      await input.beforeSubmit?.(); // apply's submitting mark + lease check; a throw stops the send
      await fp.act(
        { kind: "click" },
        { css: "[data-ora-pager]" },
        { goal: "submit the application", irreversible: true },
      );
      for (let t = 0; t < 60_000; t += 1_500) {
        await fp.wait(1_500);
        const body = (await fp.text()).toLowerCase();
        if (
          /thank you for (applying|your application|your interest)|application (was|has been) (successfully )?(submitted|received)|we('ve| have) received your application|you('ve| have) (successfully )?applied/.test(
            body,
          ) ||
          /\/(thank-?you|confirmation)\b/.test(fp.url()) ||
          (/\/my-profile\b/.test(fp.url()) && /applied|under review|submitted/.test(body))
        ) {
          return { status: "submitted", filled, screenshot: await shoot() };
        }
        const errs = await errorsOn(fp);
        if (errs.length && t > 4_500)
          fp.human(`the form refused it: ${errs.slice(0, 3).join("; ")}`);
      }
      fp.human("no confirmation 60 s after submit");
    }
    fp.human("more than 10 sections");
  },
});

// site module (designs/2026-12-01-flow-compile.md "Site module contract"); hosts run on the lowercased link.
// careers.oracle.com (Oracle's own board, a #-route) is left out: its one row has no oraclecloud apply link.
export const site = "oracle";
export const hosts = [/^https?:\/\/[^/]+\.oraclecloud\.com\/hcmui\/candidateexperience\//];
export const reads = "flow";
export const apply = oracleApply;
