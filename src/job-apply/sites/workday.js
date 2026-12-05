// Workday apply: one posting on any <tenant>.wdN.myworkdayjobs.com board.
// Same contract and hand-offs as flows/sites/greenhouse.mjs.
//
// Every tenant asks for its own account. The first visit creates it with the
// applicant's email and password (input.applicant, applicant.js); the tenant is
// then remembered by applicant.accounts and later visits sign in. The wizard is the same on every tenant, driven by Workday's own
// data-automation-id attributes: My Information, My Experience, Application
// Questions, Voluntary Disclosures, Self Identify, Review.
//
// Account, field reader and fill by kind: workday-core.js (shared with careers' task flow).
import { takeShot } from "../../browser/capture.js";
import { defineFlow } from "../../browser/flow-api.js";
import { clean, match } from "../answers.js";
import { applicantOf } from "../applicant.js";
import { fillField, id, NEXT, pageErrors, readFields, workdayAccount } from "../workday-core.js";

const UPPED = new WeakSet(); // pages that got this run's résumé

export const applyUrl = (link) =>
  link
    .replace(/[?#].*$/, "")
    .replace(/\/apply(\/.*)?$/, "")
    .replace(/\/$/, "") + "/apply/applyManually";

export const workdayApply = defineFlow({
  site: "workday",
  name: "workday-apply",
  /**
   * input: { url, answers, region, files: { resume, attach, transcript }, dryRun, screenshot }
   * out:   { status: "submitted" | "filled", filled: [{label, answer}], screenshot? }
   */
  async run(fp, input) {
    const page = fp.page,
      host = new URL(input.url).host;
    const click = (sel) => page.locator(sel).first().click({ force: true });
    // Review's Submit shares the Next ids on some tenants: a Next click there would send without beforeSubmit
    const nextSubmits = () =>
      page
        .locator(NEXT)
        .allInnerTexts()
        .then(
          (ts) => ts.some((t) => /submit/i.test(t)),
          () => false,
        );
    const errors = () => pageErrors(page);

    // --- account -----------------------------------------------------------
    const acct = workdayAccount(fp, {
      host,
      back: applyUrl(input.url),
      isBack: (u) => /apply/.test(u),
      ready: `${NEXT}, ${id("formField-country")}`,
      applicant: applicantOf(fp, input),
    });
    await acct.enter();
    if (await acct.account()) {
      // A run that submitted but read a false error: the tenant says so now.
      if (/you've already applied for this job/i.test(await fp.text()))
        return {
          status: "submitted",
          filled: [{ label: "note", answer: "already applied (an earlier run submitted)" }],
          screenshot: undefined,
        };
      await acct.settle();
    }

    // --- wizard ------------------------------------------------------------
    const filled = [];
    let prev = "",
      stuck = 0,
      grew = false,
      reloaded = false;
    const seen = new Set(); // labels met on this page: an answer can reveal the next question (Cisco chains three)
    for (let step = 0; step < 14; step++) {
      await fp.wait(2_000);
      const title = await page.evaluate(
        () =>
          document
            .querySelector('[data-automation-id="progressBarActiveStep"]')
            ?.innerText.replace(/\s+/g, " ")
            .trim() || "",
      );
      // Next did not move the page twice: the page refuses a field. Say which, now.
      if (title !== prev) seen.clear();
      stuck = title === prev ? (grew ? stuck : stuck + 1) : 0;
      prev = title;
      // "A phone number (an address) already exists": the saved draft holds one and the page sent a second. A reload shows the draft's own values; the fill then skips them.
      if (
        stuck &&
        !reloaded &&
        /already exists for this application/i.test((await errors()).join(" "))
      ) {
        reloaded = true;
        await page.reload({ waitUntil: "domcontentloaded" });
        await fp.wait(6_000);
        prev = "";
        stuck = 0;
        seen.clear();
        continue;
      }
      if (stuck >= 2)
        fp.human(
          `stuck on "${title}": ${(await errors()).join("; ").slice(0, 300) || "no error shown"}`,
        );
      const last = /review/i.test(title) || (await nextSubmits());
      if (last) break;
      const raw = await readFields(fp);
      const fields = raw.map((f) => ({ ...f, label: clean(f.label) }));
      const { filled: hits, open } = match(fields, input.answers, input.region);
      grew = fields.some((f) => !seen.has(f.label));
      fields.forEach((f) => seen.add(f.label));
      if (open.length)
        fp.human(`no answer for ${open.map((q) => `"${q}"`).join(", ")}`.slice(0, 1500));
      if (process.env.WD_DEBUG)
        console.error(
          `STEP ${step} "${title}"\n` +
            hits
              .map(
                (f) =>
                  `  ${f.kind.padEnd(8)} ${f.label.slice(0, 50)} => ${/SECRET/.test(f.raw) ? "[profile]" : f.answer}`,
              )
              .join("\n"),
        );
      for (const f of hits) {
        const ok = await fillField(fp, f, input.region);
        if (!ok) continue;
        filled.push({ label: f.label, answer: f.answer });
        if (ok === "held") continue;
        await fp.wait(250);
      }
      // My Experience: the résumé goes in once; the tenant's parser fills the rest where it can.
      const up = page.locator("input[type=file]").first();
      // a tenant keeps the résumé from an earlier try (PIMCO 12-01 sent October's): delete it, upload the current one, once per run
      if (input.files?.resume && (await up.count()) && !UPPED.has(page)) {
        const del = page.locator(
          `${id("delete-file")}, [data-automation-id="file-upload-item"] button[aria-label*="elete" i]`,
        );
        for (let n = await del.count(); n > 0; n--) {
          await del
            .first()
            .click({ force: true })
            .catch(() => {});
          await fp.wait(800);
        }
        if (await page.locator(id("file-upload-successful")).count())
          fp.human(`an old résumé would not delete on "${await page.title()}"`);
        await up.setInputFiles(input.files.resume);
        UPPED.add(page);
        await page
          .locator(id("file-upload-successful"))
          .first()
          .waitFor({ timeout: 30_000 })
          .catch(() => {});
        filled.push({ label: "Resume/CV", answer: "resume" });
        // posting extras (cover letter, transcript): same drop zone, one file each
        for (const [n, f] of (input.files.attach ?? []).entries()) {
          await fp.wait(800);
          await page.locator("input[type=file]").first().setInputFiles(f);
          await page
            .locator(id("file-upload-successful"))
            .nth(n + 1)
            .waitFor({ timeout: 30_000 })
            .catch(() => fp.human(`${f.split("/").pop()} did not upload on "${page.url()}"`));
          filled.push({ label: "Attachment", answer: f.split("/").pop() });
        }
      }
      // My Work Availability (an internship is full time): "I'm flexible" covers every slot.
      const flex = page.getByRole("checkbox", { name: /i'?m flexible/i }).first();
      if ((await flex.count()) && !(await flex.isChecked().catch(() => true))) {
        await flex.check({ force: true }).catch(() => {});
        filled.push({ label: "Work availability", answer: "I'm flexible" });
      }
      await page.keyboard.press("Escape");
      const stepTitle = () =>
        page.evaluate(
          () =>
            document
              .querySelector('[data-automation-id="progressBarActiveStep"]')
              ?.innerText.replace(/\s+/g, " ")
              .trim() || "",
        );
      // The first click can only close an open list: click again when the step did not change.
      for (let t = 0; t < 3; t++) {
        if (process.env.WD_DEBUG)
          console.error(
            "NEXT",
            await page
              .locator(NEXT)
              .evaluateAll((bs) =>
                bs.map(
                  (b) =>
                    `${b.getAttribute("data-automation-id")}:${b.innerText}:${b.disabled}:${b.getAttribute("aria-disabled")}`,
                ),
              ),
          );
        if (await nextSubmits()) break; // the step moved to Review: only the guarded click below may send
        await (t
          ? page
              .locator(NEXT)
              .first()
              .evaluate((b) => b.click())
          : click(NEXT));
        let moved = false; // poll, at most the old fixed 3 s
        for (let w = 0; w < 3_000 && !moved; w += 250) {
          await fp.wait(250);
          moved = (await stepTitle()) !== title || (await errors()).length > 0;
        }
        if (moved) break;
      }
      if (process.env.WD_DEBUG) {
        console.error("AFTER NEXT", JSON.stringify(await errors()));
        await takeShot(page, {
          path: `${process.env.WD_DEBUG}/after-next-${step}.png`,
          fullPage: true,
        });
      }
    }
    // --- review and submit -------------------------------------------------
    const shoot = async () => {
      if (input.screenshot) await takeShot(page, { path: input.screenshot, fullPage: !input.film });
      return input.screenshot;
    };
    if (input.dryRun) {
      await input.judge?.(page);
      return { status: "filled", filled, screenshot: await shoot() };
    } // judge: tools/dry-check.mjs re-read
    const agree = page.locator(id("agreementCheckbox")); // some tenants ask a final consent
    if (await agree.count())
      await agree
        .first()
        .check({ force: true })
        .catch(() => {});
    await input.beforeSubmit?.(); // apply's submitting mark + lease check; a throw stops the send
    await click(NEXT);
    const done =
      /application (has been )?submitted|thank you for (applying|your (application|interest))|we.{0,20}received your application|congratulations/i;
    for (let t = 0; t < 20; t++) {
      await fp.wait(2_000);
      // The "Congratulations" dialog sits outside the main text on some tenants (Toro): read dialogs too.
      const body = `${await fp.text()} ${await page
        .locator('[role="dialog"]')
        .allInnerTexts()
        .then(
          (t) => t.join(" "),
          () => "",
        )}`;
      if (
        done.test(body) ||
        /\/(confirmation|applicationSubmitted)|[?&]Job_Application_ID=/i.test(fp.url())
      )
        return { status: "submitted", filled, screenshot: await shoot() };
      const errs = await errors();
      if (errs.length) fp.human(`workday review: ${errs.join("; ").slice(0, 250)}`);
    }
    fp.human("workday: no confirmation after submit");
  },
});

// site module (designs/2026-12-01-flow-compile.md "Site module contract"); hosts run on the lowercased link
export const site = "workday";
export const hosts = [/workday/]; // myworkdayjobs, zapply workday- links too
export const reads = "flow"; // questions change per step: the flow reads them
export const apply = workdayApply;
