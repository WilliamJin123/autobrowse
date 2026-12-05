// Workday parts shared by the apply flow (workday.mjs) and the task flow (workday-task.mjs):
// the tenant account (sign in, create, verify, reset), the field reader and the fill by kind.
// Moved out of workday.mjs 2026-12-02; apply passes the same values it used inline.
//
// Field kinds (2026-10):
//   text            input / textarea
//   select          button[aria-haspopup=listbox]; options render in a popup while open
//   search          multiSelectContainer: type, then pick a prompt option
//   checkbox, radio click the label
//   date            month / day / year spinbuttons
import { takeShot } from "../browser/capture.js";

export const id = (s) => `[data-automation-id="${s}"]`;
export const NEXT = [id("pageFooterNextButton"), id("bottom-navigation-next-button")].join(", ");
// Some tenants show social sign-in buttons first (KLA, NVIDIA): take the email path.
export const EMAIL_BTN = `${id("SignInWithEmailButton")}, button:has-text("Sign in with email")`;

/** Field errors, plus the "Errors Found" page banner (its items have no stable id). */
export const pageErrors = (page) =>
  page.evaluate(() => {
    const found = [
      ...document.querySelectorAll(
        '[data-automation-id="errorMessage"], [data-automation-id="errorBanner"], [role=alert]',
      ),
    ]
      .map((e) => e.innerText.replace(/\s+/g, " ").trim())
      .filter((t) => t && !/successfully (uploaded|saved)/i.test(t));
    const body = document.body.innerText.replace(/\s+/g, " "),
      k = body.indexOf("Errors Found");
    if (!found.length && k >= 0) found.push(body.slice(k + 12, k + 220).trim());
    return found;
  });

/**
 * One tenant's candidate account on `fp`.
 *   back:    the page to return to after sign-in (apply: the applyManually URL)
 *   isBack:  url → already there (apply: /apply/)
 *   ready:   selector that shows the page is there (apply: Next or the country field)
 *   noCreate: never make an account (task runs: the account exists or the run stops)
 *   applicant: email, password, accounts, mail (applicant.js)
 * enter(): open `back`, take the email path. signIn(): sign in, create, verify or reset, then go back.
 * settle(): wait for `ready`, with the verify and sign-in retries.
 */
export function workdayAccount(fp, { host, back, isBack, ready, noCreate = false, applicant }) {
  const page = fp.page;
  const { email: EMAIL, password: pw, mail } = applicant;
  const known = () => applicant.accounts.has("workday", host);
  const remember = (h) => applicant.accounts.remember("workday", h);
  const click = (sel) => page.locator(sel).first().click({ force: true });
  const errors = () => pageErrors(page);
  const tried = new Set();

  async function enter() {
    await fp.open(back, { allowWall: true });
    // A slow tenant (NVIDIA) can sit on a loading skeleton past 30 s: reload once and wait longer.
    const FIRST = `${id("email")}, ${ready}, ${EMAIL_BTN}`;
    if (
      !(await page.waitForSelector(FIRST, { timeout: 30_000 }).then(
        () => true,
        () => false,
      ))
    ) {
      if (
        /page you are looking for doesn.t exist|no longer (available|accepting)|job (posting )?(has been|is) (closed|filled|removed)/i.test(
          await fp.text(),
        )
      )
        fp.human("posting closed");
      await fp.open(back, { allowWall: true });
      await page
        .waitForSelector(FIRST, { timeout: 60_000 })
        .catch(() => fp.human(`no Workday form at ${fp.url()}`));
    }
    if (
      await page
        .locator(EMAIL_BTN)
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await page.locator(EMAIL_BTN).first().click({ force: true });
      await page
        .waitForSelector(id("email"), { timeout: 15_000 })
        .catch(() => fp.human(`no email sign-in form at ${fp.url()}`));
      // The email path opens on sign-in; a new tenant needs the create-account form.
      if (
        !noCreate &&
        !known() &&
        !(await page
          .locator(id("verifyPassword"))
          .first()
          .isVisible()
          .catch(() => false))
      ) {
        await click(id("createAccountLink"));
        await fp.wait(1_500);
      }
    }
  }

  const signIn = async () => {
    if (
      await page
        .locator(EMAIL_BTN)
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await page.locator(EMAIL_BTN).first().click({ force: true });
      await fp.wait(1_500);
    }
    const submit = page.locator(id("signInSubmitButton")).first();
    if (!(await submit.isVisible().catch(() => false))) {
      await click(id("signInLink"));
      await submit
        .waitFor({ timeout: 15_000 })
        .catch(() => fp.human(`no sign-in form at ${fp.url()}`));
    }
    await fp.wait(800);
    await page.locator(id("email")).first().fill(EMAIL);
    await page.locator(id("password")).first().fill(pw);
    await click(id("signInSubmitButton"));
    if (process.env.WD_DEBUG) {
      await fp.wait(5_000);
      console.error(
        "SIGNIN",
        fp.url(),
        JSON.stringify(await errors()),
        await page
          .locator(id("email"))
          .first()
          .inputValue()
          .catch(() => "?"),
      );
    }
  };
  // A tenant that wants the account's email verified: open the link from the UW inbox, then sign in.
  // A second call means the first link did not take (used or expired): ask for a fresh mail.
  const verify = async () => {
    if (tried.size) {
      await fp.open(back, { allowWall: true });
      await fp.wait(3_000);
      if (
        await page
          .locator(id("email"))
          .first()
          .isVisible()
          .catch(() => false)
      ) {
        await signIn();
        await fp.wait(4_000);
      }
      // Verified meanwhile (the mail job opened the link): signed in, nothing to resend.
      if (!/verif/i.test((await errors()).join(" "))) return;
      const resend = page
        .locator(
          'button:has-text("Resend Account Verification"), a:has-text("Resend Account Verification")',
        )
        .first();
      if (!(await resend.isVisible().catch(() => false)))
        fp.human(`${host}: verification link did not take; no resend control`);
      await resend.click();
      await fp.wait(3_000);
    }
    const link = await mail.link({ host, skip: tried });
    if (!link) fp.human(`${host} wants the new account's email verified; no mail with the link`);
    tried.add(link);
    await fp.open(link, { allowWall: true });
    await fp.wait(5_000);
    await fp.open(back, { allowWall: true });
    await fp.wait(3_000);
    await signIn();
    await fp.wait(4_000);
  };
  // The tenant has an account under another password (made by hand, or long ago): reset it from the inbox.
  const reset = async () => {
    await click(id("forgotPasswordLink"));
    await fp.wait(1_500);
    await page.locator(id("email")).first().fill(EMAIL);
    await click(`${id("resetPasswordButton")}, ${id("resetPasswordSubmitButton")}`);
    await fp.wait(3_000);
    const link = await mail.link({
      host,
      subject: /reset|password/i,
      linkRe: /reset|password|token/i,
    });
    // No mail: Workday sends one only to an existing account, so the account was never made. Make it now.
    if (!link) {
      if (noCreate) fp.human(`${host}: sign-in failed; password reset sent no mail`);
      await fp.open(back, { allowWall: true });
      await fp.wait(3_000);
      // The page draws a grey placeholder first: wait for the sign-in or create form itself.
      await page
        .waitForSelector(`${id("createAccountLink")}, ${id("email")}, ${EMAIL_BTN}`, {
          timeout: 30_000,
        })
        .catch(() => {});
      if (
        await page
          .locator(EMAIL_BTN)
          .first()
          .isVisible()
          .catch(() => false)
      ) {
        await page.locator(EMAIL_BTN).first().click({ force: true });
        await fp.wait(1_500);
      }
      await click(
        `${id("createAccountLink")}, button:has-text("Create Account"), a:has-text("Create Account")`,
      ).catch(() => {});
      await fp.wait(2_000);
      if (
        !(await page
          .locator(id("verifyPassword"))
          .first()
          .isVisible()
          .catch(() => false))
      )
        fp.human(`${host}: password reset sent; no mail with the link; no create-account form`);
      return create();
    }
    await fp.open(link, { allowWall: true });
    await fp.wait(4_000);
    for (const f of await page
      .locator(
        `${id("password")}, ${id("verifyPassword")}, ${id("newPassword")}, ${id("confirmPassword")}, input[type=password]`,
      )
      .all())
      await f.fill(pw).catch(() => {});
    await click(
      `${id("resetPasswordSubmitButton")}, ${id("changePasswordSubmitButton")}, button[type=submit], button:has-text("Submit")`,
    );
    await fp.wait(4_000);
    await fp.open(back, { allowWall: true });
    await fp.wait(3_000);
    await signIn();
    await fp.wait(4_000);
  };
  const wrongPassword = async () =>
    /wrong email address or password|account might be locked|invalid (email|password)|reset your password/i.test(
      (await errors()).join(" "),
    );
  const create = async () => {
    if (noCreate) fp.human(`${host}: no account to sign in with`);
    await page.locator(id("email")).first().fill(EMAIL);
    await page.locator(id("password")).first().fill(pw);
    await page.locator(id("verifyPassword")).first().fill(pw);
    const box = page.locator(id("createAccountCheckbox")).first();
    if (await box.count()) await box.check({ force: true });
    await click(id("createAccountSubmitButton"));
    await fp.wait(5_000);
    if (process.env.WD_DEBUG)
      console.error(
        "CREATED",
        fp.url(),
        JSON.stringify(await errors()),
        (await fp.text()).replace(/\s+/g, " ").slice(0, 300),
      );
    if (
      await page
        .locator(id("email"))
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      const body = (await fp.text()).toLowerCase();
      if (/already|exists/.test(body)) await signIn();
      else if (/verify|verification/.test(body)) await verify();
    }
  };

  /** True when the email form was there (a sign-in ran). */
  async function account() {
    if (
      !(await page
        .locator(id("email"))
        .first()
        .isVisible()
        .catch(() => false))
    )
      return false;
    if (known() || noCreate) await signIn();
    else await create();
    await fp.wait(3_000);
    if (process.env.WD_DEBUG) console.error("SIGNIN", fp.url(), JSON.stringify(await errors()));
    if (await wrongPassword()) await reset();
    // Sign-in refused until the account's email is verified.
    if (
      /verify your account|verification email|email has been sent/i.test(
        (await errors()).join(" ") + " " + (await fp.text()).slice(0, 3000),
      )
    )
      await verify();
    // Sign-in lands on the candidate home, not the application: go back to it.
    await fp.wait(5_000);
    remember(host);
    if (!isBack(fp.url())) await fp.open(back, { allowWall: true });
    // Workday sometimes answers "Something went wrong" right after sign-in: reload twice before giving up.
    for (let t = 0; t < 2 && /something went wrong/i.test(await fp.text()); t++) {
      await fp.wait(3_000);
      await fp.open(back, { allowWall: true });
      await fp.wait(3_000);
    }
    return true;
  }

  async function settle() {
    const isReady = () =>
      page.waitForSelector(ready, { timeout: 30_000 }).then(
        () => true,
        () => false,
      );
    if (await isReady()) return;
    // The "verify your account" error shows only after sign-in settles.
    if (/verif|email has been sent/i.test((await errors()).join(" "))) {
      await verify();
      if (!isBack(fp.url())) await fp.open(back, { allowWall: true });
    }
    // Landed on the tenant's own /login page (after a verification, say): sign in there, then back to the form.
    else if (
      (await page
        .locator(id("email"))
        .first()
        .isVisible()
        .catch(() => false)) ||
      (await page
        .locator(EMAIL_BTN)
        .first()
        .isVisible()
        .catch(() => false))
    ) {
      await signIn();
      await fp.wait(4_000);
      if (await wrongPassword()) await reset();
      await fp.open(back, { allowWall: true });
    }
    // Still "verify your account": that link did not take; resend once and try the new one.
    if (!(await isReady()) && /verif/i.test((await errors()).join(" ")) && tried.size < 2) {
      await verify();
      if (!isBack(fp.url())) await fp.open(back, { allowWall: true });
    }
    if (!(await isReady()))
      fp.human(
        `workday sign-in stopped: ${(await errors()).join("; ").slice(0, 200) || (/something went wrong/i.test(await fp.text()) ? "something went wrong" : fp.url())}`,
      );
  }

  return { enter, account, settle, signIn, errors };
}

/** Every visible form field: label, kind, required, id (data-wf). Selects get their options later. */
export const FIELDS = `(() => {
  const txt = (e) => (e?.innerText || e?.textContent || "").replace(/\\s+/g, " ").trim();
  const out = [];
  [...document.querySelectorAll('[data-automation-id^="formField-"]')].forEach((f, k) => {
    if (f.parentElement?.closest('[data-automation-id^="formField-"]')) return;
    if (!f.getBoundingClientRect().height) return;
    // a checkbox or radio option's own label is never the question (the group's question is its legend: Plexus "1st", BMO "Remote / Virtual")
    const isOpt = (l) => { const i = l.htmlFor && document.getElementById(l.htmlFor); return (i && /checkbox|radio/.test(i.type)) || !!l.querySelector("input[type=checkbox], input[type=radio]"); };
    const label = txt([...f.querySelectorAll("label")].find((l) => !isOpt(l))) || txt(f.querySelector("legend")) || txt(f).split("\\n")[0];
    const q = (s) => f.querySelector(s);
    let kind = null;
    if (q("button[aria-haspopup=listbox]")) kind = "select";
    else if (q('[data-automation-id="multiSelectContainer"]') || q('input[data-automation-id="searchBox"]')) kind = "search";
    else if (f.querySelectorAll('input[type=checkbox]').length > 1) kind = "checkboxes";
    else if (q('input[type=checkbox]')) kind = "checkbox";
    else if (q('input[type=radio]')) kind = "radio";
    else if (q('[data-automation-id^="dateSection"]')) kind = "date";
    else if (q("textarea, input[type=text], input:not([type])")) kind = "text";
    if (!kind) return;
    f.setAttribute("data-wf", String(k));
    // one box: its own label is its one option ("I Accept."), so consent rules read it (Viavi Voluntary Disclosures)
    const radios = kind === "radio" || kind === "checkboxes" || kind === "checkbox" ? [...f.querySelectorAll(kind === "radio" ? "input[type=radio]" : "input[type=checkbox]")].map((r) => txt(document.querySelector('label[for="' + CSS.escape(r.id) + '"]')) || r.value).filter((o) => kind !== "checkbox" || o) : [];
    out.push({ id: String(k), label, kind, required: /\\*/.test(label) || !!f.querySelector("[aria-required=true], [required]"), options: radios, value: kind === "text" ? (q("textarea, input")?.value || "") : kind === "search" ? txt(q('[data-automation-id="selectedItemList"]')) : kind === "select" ? txt(q("button[aria-haspopup=listbox]")) : "" });
  });
  return out;
})()`;

const box = (page, f) => page.locator(`[data-wf="${f.id}"]`);
// The sticky footer covers a control near the bottom edge: centre it before any click.
const centre = (page, f) => box(page, f).evaluate((e) => e.scrollIntoView({ block: "center" }));

/** The page's fields (FIELDS), each select's options read by opening it once. */
export async function readFields(fp) {
  const page = fp.page;
  const raw = await page.evaluate(FIELDS);
  // Selects carry their options only while open: read each once, then match.
  for (const f of raw) {
    if (f.kind !== "select") continue;
    // A click right after another list closed can miss: try twice.
    for (let t = 0; t < 3 && !f.options.length; t++) {
      await centre(page, f);
      await box(page, f).locator("button[aria-haspopup=listbox]").first().click({ force: true });
      await page
        .waitForSelector("li[role=option]", { state: "visible", timeout: 4_000 })
        .catch(() => {});
      await fp.wait(400);
      f.options = await page.locator("li[role=option]").evaluateAll((os) =>
        os
          .filter((o) => o.getBoundingClientRect().height)
          .map((o) => (o.innerText || "").replace(/\s+/g, " ").trim())
          .filter((t) => t && !/^select one$/i.test(t)),
      );
      if (!f.options.length) {
        await page.keyboard.press("Escape");
        await fp.wait(500);
      }
    }
    if (process.env.WD_DEBUG) console.error(`OPTIONS ${f.label}: ${JSON.stringify(f.options)}`);
    await page.keyboard.press("Escape");
    await fp.wait(300);
  }
  return raw;
}

/** A multiSelect search: type the term, pick the closest prompt option; a hierarchy (source categories) goes down until a leaf. */
export async function pickSearch(page, fp, el, term) {
  const input = el.locator("input").first();
  await input.click({ force: true });
  // A failed term stays in the box: clear it, or the next term types onto it.
  await input.fill("").catch(() => {});
  await page.keyboard.type(term, { delay: 40 });
  await page.keyboard.press("Enter");
  for (let level = 0; level < 4; level++) {
    await fp.wait(level ? 1_200 : 2_500);
    // Enter alone can already pick the first match.
    if (await el.locator('[data-automation-id="selectedItem"]').count()) {
      await page.keyboard.press("Escape");
      return true;
    }
    let texts = await page
      .locator('[data-automation-id="activeListContainer"] [data-automation-id="promptOption"]')
      .evaluateAll((os) =>
        os
          .filter((o) => o.getBoundingClientRect().height)
          .map((o) => (o.innerText || "").replace(/\s+/g, " ").trim()),
      );
    if (!texts.length) {
      await page.keyboard.press("Escape");
      if (process.env.WD_DEBUG) {
        await takeShot(page, { path: `${process.env.WD_DEBUG}/pick-${level}.png` });
        console.error(
          "PICK empty at",
          level,
          await page.evaluate(() =>
            [...document.querySelectorAll("[data-automation-id]")]
              .map((e) => e.getAttribute("data-automation-id"))
              .filter((x) => /prompt|list|menu|option/i.test(x))
              .join(","),
          ),
        );
      }
      return false;
    }
    if (level === 0 && !texts.some((t) => t.toLowerCase().includes(term.toLowerCase()))) {
      await fp.wait(2_500);
      texts = await page
        .locator('[data-automation-id="activeListContainer"] [data-automation-id="promptOption"]')
        .evaluateAll((os) =>
          os
            .filter((o) => o.getBoundingClientRect().height)
            .map((o) => (o.innerText || "").replace(/\s+/g, " ").trim()),
        );
    }
    const want = "job board|career site|external|website|online|internet|linkedin|search|other";
    const pick =
      texts.find((t) => t.toLowerCase().includes(term.toLowerCase())) ||
      texts.find((t) => new RegExp(want, "i").test(t)) ||
      (level > 0 ? texts[0] : null);
    if (process.env.WD_DEBUG)
      console.error(`PICK L${level} ${JSON.stringify(texts.slice(0, 12))} -> ${pick}`);
    if (!pick) {
      await page.keyboard.press("Escape");
      return false;
    }
    await page
      .locator('[data-automation-id="activeListContainer"] [data-automation-id="promptOption"]', {
        hasText: pick,
      })
      .first()
      .click({ force: true });
    await fp.wait(800);
    if (process.env.WD_DEBUG)
      await takeShot(page, { path: `${process.env.WD_DEBUG}/pick-after-${level}.png` });
    if (await el.locator('[data-automation-id="selectedItem"]').count()) return true;
  }
  return true;
}

/**
 * Fill one matched field (a hit from answers.match) by its kind. True: filled. "held": a default already holds
 * the answer (counts as filled). False: left as it is (hidden, the value already typed, no options, an optional search with no pick).
 * A required field it cannot fill stops the run (fp.human).
 */
export async function fillField(fp, f, region) {
  const page = fp.page;
  let a = f.answer;
  if (/overall result|\bgpa\b/i.test(f.label) && f.kind === "text") a = "3.7"; // a text box takes one number
  if (/^city$/i.test(f.label)) a = a.split(",")[0].trim();
  // A signature date is today, whatever a draft from an earlier day says.
  if (f.kind === "date" && /^(today.s )?date$|signature date|date signed/i.test(f.label))
    a = "TODAY";
  // A pay box with no posted pay: Workday takes digits only, so "Flexible" leaves it empty. Market median for an intern.
  if (
    f.kind === "text" &&
    /salary|compensation|pay (rate|expectation)|hourly (rate|wage)/i.test(f.label) &&
    !/\d/.test(a)
  )
    a = /hour/i.test(f.label)
      ? region === "canada"
        ? "30"
        : "40"
      : region === "canada"
        ? "60000"
        : "80000";
  // A pay box that takes a number rejects "$25/hr USD": keep the figure, and turn an hourly one into a yearly one for a salary box.
  if (
    f.kind === "text" &&
    /salary|compensation|pay (rate|expectation)|hourly (rate|wage)/i.test(f.label) &&
    /\d/.test(a) &&
    /[^\d.,\s]/.test(a)
  ) {
    const n = Number(a.match(/\d[\d,]*(?:\.\d+)?/)[0].replace(/,/g, ""));
    a = String(/hour|\/\s*hr/i.test(a) && !/hour/i.test(f.label) ? Math.round(n * 2080) : n);
  }
  if (/^phone number/i.test(f.label)) a = a.replace(/\D/g, "").slice(-10); // the country code is its own field
  // A default already holds the answer (Canada (+1)): leave it.
  if (
    (f.kind === "search" || f.kind === "select") &&
    f.value &&
    !/^select one$/i.test(f.value) &&
    f.value.toLowerCase().includes(a.toLowerCase().split(/[ (]/)[0])
  )
    return "held";
  // "I currently work here" hides the work block's To box: nothing to fill.
  if (
    f.kind === "date" &&
    !(await box(page, f)
      .isVisible()
      .catch(() => false))
  )
    return false;
  // A From box with a month is the work block (education From is a year): the current role began Sep 2026.
  if (
    f.kind === "date" &&
    /^from$/i.test(f.label) &&
    (await box(page, f).locator('[data-automation-id="dateSectionMonth-input"]').count())
  )
    a = "September 2026";
  await centre(page, f);
  const el = box(page, f);
  // A saved draft holds the value already: typing it again makes Workday add a second phone and refuse the page.
  const same = (x) =>
    String(x)
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
  if (f.kind === "text") {
    const t = el.locator("textarea, input").first();
    if (same(await t.inputValue().catch(() => "")).endsWith(same(a)) && same(a)) return false;
    await t.fill(a);
  } else if (f.kind === "select") {
    // No options after three opens: an info block drawn as a select (Ryan's disability text). Nothing to pick; a truly required one shows as "stuck" with its error.
    if (!f.options?.length) return false;
    for (let t = 0; t < 3; t++) {
      await el.locator("button[aria-haspopup=listbox]").first().click({ force: true });
      if (
        await page.waitForSelector("li[role=option]", { state: "visible", timeout: 4_000 }).then(
          () => true,
          () => false,
        )
      )
        break;
      await page.keyboard.press("Escape");
      await fp.wait(500);
    }
    const esc = a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    // Exact text first; else the one option that holds it ("Software Engineering" in "Engineering - Software Engineering"). No 30 s wait on a miss.
    // visible only: a closed list (another select's) can stay in the DOM and catch .first() (Citi "Advanced")
    const exact = page
      .locator("li[role=option]:visible")
      .filter({ hasText: new RegExp(`^\\s*${esc}\\s*$`) })
      .first();
    const part = page.locator("li[role=option]:visible").filter({ hasText: new RegExp(esc, "i") });
    // short click, then a DOM click: the list can scroll or redraw under Playwright's 30 s wait
    const pick = async (l) => {
      await l.click({ force: true, timeout: 6_000 }).catch(() =>
        l.evaluate((e) => {
          e.scrollIntoView({ block: "center" });
          e.click();
        }),
      );
    };
    const hit = (await exact.count()) ? exact : (await part.count()) === 1 ? part.first() : null;
    if (!hit) {
      await page.keyboard.press("Escape");
      fp.human(
        `no option "${a}" in "${f.label}" (options: ${(f.options || []).slice(0, 8).join(" / ")})`,
      );
    }
    const text = (await hit.innerText().catch(() => a)).trim();
    await pick(hit);
    // the pick can miss (Citi: the last option at the list's edge): check the button, then a DOM click, then the keyboard
    const btn = el.locator("button[aria-haspopup=listbox]").first();
    const shows = async () => {
      await fp.wait(300);
      return same(await btn.innerText().catch(() => "")) === same(text);
    };
    if (!(await shows())) {
      await btn.click({ force: true });
      await page
        .waitForSelector("li[role=option]", { state: "visible", timeout: 4_000 })
        .catch(() => {});
      const li = page
        .locator("li[role=option]:visible")
        .filter({ hasText: new RegExp(`^\\s*${esc}\\s*$`, "i") })
        .first();
      await li
        .evaluate((e) => {
          e.scrollIntoView({ block: "center" });
          for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"])
            e.dispatchEvent(new MouseEvent(t, { bubbles: true }));
        })
        .catch(() => {});
    }
    if (!(await shows())) {
      await btn.focus().catch(() => {});
      const opts = (
        await page
          .locator("li[role=option]:visible")
          .allInnerTexts()
          .catch(() => [])
      ).map((o) => o.trim());
      if (!opts.length) {
        await btn.press("Enter").catch(() => {});
        await fp.wait(500);
      }
      const all = (
        await page
          .locator("li[role=option]:visible")
          .allInnerTexts()
          .catch(() => [])
      ).map((o) => o.trim());
      const at = all.findIndex((o) => same(o) === same(text));
      if (at >= 0) {
        await page.keyboard.press("Home");
        for (let i = 0; i < at; i++) await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
      }
      if (process.env.TASK_DUMP)
        console.error(
          `dump pick ${JSON.stringify({ label: f.label, want: text, at, shows: await shows() })}`,
        );
    }
  } else if (f.kind === "search") {
    // A source "Other" often asks for a referrer's name: a job-board branch does not.
    const src = /hear about|how did you/i.test(f.label);
    let tries = [
      a,
      ...String(f.raw || "")
        .split(" | ")
        .filter((x) => x && x !== a && !/^\/|^[a-z]+:/.test(x)),
    ];
    // A skills box takes one skill per pick; a draft gives a comma list. Pick up to five.
    if (/skill/i.test(f.label)) {
      tries = [...new Set(tries.flatMap((t) => t.split(/\s*,\s*/)).filter(Boolean))];
      let n = 0;
      for (const t of tries) {
        if (n >= 5) break;
        if (await pickSearch(page, fp, el, t)) n++;
      }
      if (!n && f.required) fp.human(`no option for "${a}" in "${f.label}"`);
    } else if (
      !(
        src &&
        (await ["LinkedIn", "Careers", "Job Board"].reduce(
          async (done, t) => (await done) || pickSearch(page, fp, el, t),
          false,
        ))
      ) &&
      !(await tries.reduce(async (done, t) => (await done) || pickSearch(page, fp, el, t), false))
    ) {
      if (f.required) fp.human(`no option for "${a}" in "${f.label}"`);
      return false;
    }
  } else if (f.kind === "date") {
    // "May 2028", "2028" or a numeric month: year-only fields have no month box.
    // TODAY: a signature date (the disability form): month, day and year of today.
    const mdy = a.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const now = mdy ? new Date(+mdy[3], +mdy[1] - 1, +mdy[2]) : new Date(),
      today = a === "TODAY" || !!mdy;
    const yr = today ? String(now.getFullYear()) : a.match(/\d{4}/)?.[0],
      mo = today ? null : a.match(/[A-Za-z]{3}/)?.[0];
    const mon = today
      ? String(now.getMonth() + 1).padStart(2, "0")
      : mo
        ? String(new Date(`${mo} 1 2000`).getMonth() + 1).padStart(2, "0")
        : "";
    // A box that drops the first keys (the widget still loading) gets one more try, by click.
    const part = async (n, v) => {
      const i = el.locator(`[data-automation-id="dateSection${n}-input"]`).first();
      if (v && (await i.count())) {
        await i.evaluate((e) => {
          e.scrollIntoView({ block: "center" });
          e.focus();
        });
        await page.keyboard.type(v, { delay: 40 });
        if (!/\d/.test(await i.inputValue().catch(() => "0"))) {
          await i.click({ force: true });
          await page.keyboard.type(v, { delay: 80 });
        }
      }
    };
    const day = today ? String(now.getDate()).padStart(2, "0") : mon && "01";
    // A date already typed on an earlier pass (a chained question re-scans the page) stays: typing over it can clear it.
    // null: the widget has no such box (month/year only); inputValue on it would wait 30 s
    const have = async (n) => {
      const i = el.locator(`[data-automation-id="dateSection${n}-input"]`).first();
      return (await i.count())
        ? (await i.inputValue({ timeout: 2_000 }).catch(() => "")).replace(/\D/g, "")
        : null;
    };
    const fits = async (n, v) => {
      if (!v) return true;
      const h = await have(n);
      return h === null || +h === +v;
    };
    const done = (await fits("Month", mon)) && (await fits("Day", day)) && (await fits("Year", yr));
    if (!done) {
      await part("Month", mon);
      await part("Day", day);
      await part("Year", yr);
      await page.keyboard.press("Tab");
    } // Tab commits the value
  } else if (f.kind === "checkbox") {
    if (/^yes/i.test(a) || (f.options?.length === 1 && a === f.options[0]))
      await el
        .locator("input[type=checkbox]")
        .first()
        .evaluate((c) => {
          if (!c.checked) c.click();
        });
  } else if (f.kind === "checkboxes") {
    // A group (race, shifts): the ticks become exactly the chosen set; a saved draft's other ticks are cleared.
    const want = new Set(
      a.split(/\s*;\s*/).map((w) => {
        const i = f.options.indexOf(w);
        if (i < 0) fp.human(`no option "${w}" in "${f.label}"`);
        return i;
      }),
    );
    const boxes = el.locator("input[type=checkbox]");
    for (let i = 0; i < (await boxes.count()); i++)
      await boxes.nth(i).evaluate((c, on) => {
        if (c.checked !== on) c.click();
      }, want.has(i));
  } else if (f.kind === "radio") {
    const i = f.options.indexOf(a);
    if (i < 0) fp.human(`no option "${a}" in "${f.label}"`);
    await el
      .locator("input[type=radio]")
      .nth(i)
      .evaluate((r) => r.click());
  }
  return true;
}
