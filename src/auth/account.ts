/**
 * An account on a per-company portal, for a compiled flow: `fp.account()` (careers
 * designs/2026-12-10-compile-unblock.md D1). Each company on UltiPro, SuccessFactors or Avature
 * holds its own accounts, so a flow meets a new one at each company.
 *   stored login: one sign-in try (`fp.signIn`); refused → a reset by mail
 *   none stored: a minted password, stored first; the sign-up form; "exists" → a reset by mail
 *   a reset: a fresh minted password, stored first (the old one kept as previous), set by the mailed link
 *   a mailed code or verify link: the caller's mail reader
 * The agent's sign-in rules as code: one sign-in try; never a reset or a sign-up for a Google or
 * provider login; a lockout, a failed reset or no reset mail stops with "sign-in refused: …".
 * No reset mail on a per-company portal means no account there: the sign-up follows (`noMailIsNone`).
 */
import type { Credential, CredentialStore, SecretAudit } from "credvault";
import type { FlowPage } from "../browser/flow-api.js";
import type { Hints } from "../browser/locate.js";
import { pageCall } from "../browser/page-world.js";
import { isNameField, isPasswordField } from "../explore/sign-in-keep.js";
import type { CodeSource } from "./codes.js";
import { guardedPage } from "./guard.js";
import { LoginFailed, passwordOf } from "./login.js";
import type { PageField } from "./page-login.js";
import { withPassword } from "./password.js";
import type { SignInHolds } from "./sign-in-holds.js";
import { MINTED, mint, mintCredential } from "./signup.js";

/** What the flow knows of the portal: the login's name, the address, the controls its agent runs used. */
export interface AccountAsk {
  /** The credential's name: `<ats>@<company>` (`ultipro@mel1001mel`). */
  login: string;
  /** The account's address. */
  email: string;
  /** A word the portal's mails carry (the company), for the mail reader. */
  company?: string;
  /** The control that opens the sign-up form ("Create an account"). Absent: a link or button so named. */
  signUp?: Hints;
  /** The "Forgot password" control. Absent: a link or button so named. */
  forgot?: Hints;
  /** The sign-up form's own fields (names from the answer bank): filled before the address and passwords. */
  fill?: (fp: FlowPage) => Promise<void>;
  /** No reset mail after one wait: no account here, so make one. Default true (a per-company portal). */
  noMailIsNone?: boolean;
}

/** signed-in: the stored login worked; made: a new account; reset: the password was reset by mail. */
export type AccountOutcome = "signed-in" | "made" | "reset";

export interface MailAsk {
  kind: "reset" | "verify" | "code";
  login: string;
  email: string;
  company?: string;
  /** Only mail after this. */
  since: Date;
}

/** The caller's inbox: the newest reset or verify link (null after its one wait), a mailed code. */
export interface MailReader {
  link(ask: MailAsk): Promise<string | null>;
  code?(ask: MailAsk): Promise<string | null>;
}

export interface AccountOptions {
  store: CredentialStore;
  /** Absent: a reset or a verify link stops the flow. */
  mail?: MailReader;
  /** A mailed code when `mail.code` is absent. */
  codes?: CodeSource;
  /** The sign-in holds: a held login skips its sign-in; a reset that worked lifts the hold. */
  holds?: SignInHolds;
  audit?: SecretAudit;
  now?: () => Date;
  /** Draws a password (tests pass a fixed one). */
  draw?: () => string;
}

export type AccountHook = (fp: FlowPage, ask: AccountAsk) => Promise<AccountOutcome>;

export const EXISTS =
  /already (exists|registered|in use|taken|associated|have an account)|account (already )?(exists )?(with|for|using) (this|that|the) e-?mail|e-?mail (address )?(is )?(already )?(in use|registered|taken|exists)|user(name)? (already )?exists/i;
export const LOCKED =
  /(account|user|profile) (is |has been )?(locked|disabled|suspended|blocked)|too many (failed |unsuccessful |invalid )?(sign[- ]?in |log[- ]?in |login |password )?attempts|temporarily (locked|blocked|disabled)/i;
export const VERIFY =
  /verify your (e-?mail|account|address)|check your (e-?mail|inbox)|(activation|verification|confirmation) (link|e-?mail)|activate your account|confirm your (e-?mail|account)/i;
const GOOGLE_HOST = /(^|\.)accounts\.google\.com$/i;
const PROVIDER_LOGIN = /^(google|microsoft|apple|github)(@|$)/i;

const named = (re: string): Hints[] => [
  { role: "link", name: re },
  { role: "button", name: re },
];
const FORGOT = named("/forgot|reset (your )?password/i");
/** Opens the sign-in view where a sign-up form shows first. */
const SIGN_IN = named("/^(please )?(sign|log) ?in$/i");
const SIGN_UP = named("/create (an |your )?account|sign ?up|register|new (user|candidate)/i");

const MARK = "data-ab-account";
const at = (f: PageField): Hints => ({ css: `[${MARK}="${f.i}"]` });
const CODE_WORD = /code|otp|pin|token|verif/i;
const words = (f: PageField) => [f.name, f.id, f.placeholder].filter(Boolean).join(" ");

/** The boxes of the page's form: addresses, passwords, a code. */
export function accountFields(fields: readonly PageField[]): {
  emails: PageField[];
  passwords: PageField[];
  code: PageField | null;
} {
  const passwords = fields.filter(
    (f) => isPasswordField(f) && !f.autocomplete.includes("one-time-code"),
  );
  const code =
    fields.find(
      (f) =>
        f.autocomplete.includes("one-time-code") ||
        (!passwords.includes(f) && CODE_WORD.test(words(f)) && !/mail/i.test(words(f))),
    ) ?? null;
  const emails = fields.filter(
    (f) =>
      f !== code &&
      !passwords.includes(f) &&
      (f.inputType === "email" ||
        f.autocomplete.includes("email") ||
        /e-?mail/i.test(`${words(f)} ${f.label ?? ""}`)) &&
      isNameField(f),
  );
  return { emails, passwords, code };
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The hook a flow runner gets (`RunnerOptions.account`). */
export function accountProvider(o: AccountOptions): AccountHook {
  const now = o.now ?? (() => new Date());
  const draw = o.draw ?? (() => mint(MINTED));
  return async (fp, ask) => {
    const { login, email } = ask;
    const start = fp.url();
    const refused = (why: string): never => fp.human(`sign-in refused: ${login}: ${why}`);
    let resetTried = false;
    let madeTried = false;

    const fields = async () =>
      accountFields(await pageCall(fp.page, "signin.fields", MARK).catch(() => []));
    const read = async () => (await fp.text().catch(() => "")).slice(0, 4000);
    /** Clicks the first of `hints` that shows. */
    const press = async (hints: readonly Hints[], goal: string) => {
      for (const h of hints)
        if (await fp.has(h, 3_000).catch(() => false)) {
          await fp.act({ kind: "click" }, h, { goal, repair: false });
          await settle(fp.url());
          return true;
        }
      return false;
    };
    /** Waits for the page to move on after a submit: a new URL, or the box gone. */
    const settle = async (from: string, box?: PageField) => {
      for (let t = 0; t < 10_000; t += 500) {
        await fp.wait(500);
        if (fp.url() !== from) break;
        if (box && !(await fp.has(at(box)).catch(() => false))) break;
      }
      await fp.wait(1_500);
    };
    const submit = async (box: PageField, goal: string) => {
      const from = fp.url();
      if (await pageCall(fp.page, "signin.markSubmit", { mark: MARK, i: box.i }).catch(() => false))
        await fp.act({ kind: "click" }, { css: `[${MARK}="submit"]` }, { goal });
      else await fp.act({ kind: "press", key: "Enter" }, at(box), { goal });
      await settle(from, box);
      // the browser's own error page is no answer: no account made, no reset mail asked
      if (fp.url().startsWith("chrome-error:"))
        fp.human(`account: the page failed to load at "${goal}" for ${login}`);
    };
    /** Each password box gets the credential's password, through the guard (audited, password boxes only). */
    const typePasswords = async (cred: Credential, boxes: readonly PageField[]) => {
      const guarded = guardedPage(fp, {
        name: login,
        cred,
        domains: [],
        site: login,
        by: "account",
        ...(o.audit ? { audit: o.audit } : {}),
      });
      const password = passwordOf(login, cred);
      for (const box of boxes)
        await guarded.act({ kind: "fill", value: password }, at(box), {
          goal: "type the password",
        });
    };
    const stopOnLock = async () => {
      const said = await read();
      const lock = LOCKED.exec(said);
      if (lock) refused(`the portal says "${lock[0]}"`);
    };
    const signIn = async (): Promise<boolean> => {
      try {
        const got = await fp.signIn(login);
        if (got === "no-login") fp.human("account: this runner has no sign-in hook");
        // a page-form sign-in reads "no password box" as signed in: a lock page has none
        await stopOnLock();
        return got === "signed-in";
      } catch (e) {
        if (!(e instanceof LoginFailed)) throw e;
        await stopOnLock();
        return false;
      }
    };
    const back = async () => {
      if (fp.url() !== start) await fp.open(start, { allowWall: true });
    };
    const mailCode = async (cred: Credential, since: Date) =>
      (await o.mail?.code?.({
        kind: "code",
        login,
        email,
        ...(ask.company ? { company: ask.company } : {}),
        since,
      })) ??
      (o.codes?.offers("email", cred)
        ? await o.codes.get(
            { site: login, kind: "email", since, ...(ask.company ? { hint: ask.company } : {}) },
            cred,
          )
        : null);

    /** Sign-up with the stored (minted) password; "exists" goes to a reset. */
    const make = async (): Promise<AccountOutcome> => {
      madeTried = true;
      const cred = await mintCredential(o.store, { site: login, email });
      await press(ask.signUp ? [ask.signUp] : SIGN_UP, "open the sign-up form");
      await ask.fill?.(fp);
      const form = await fields();
      const box = form.passwords[0];
      if (!box) return fp.human(`account: no sign-up form for ${login} on ${hostOf(fp.url())}`);
      for (const e of form.emails)
        await fp.act({ kind: "fill", value: email }, at(e), { goal: "type the email" });
      await typePasswords(cred, form.passwords);
      const since = now();
      await submit(box, "create the account");
      await stopOnLock();
      let said = await read();
      if (EXISTS.test(said)) return reset("the portal says the account exists");
      const after = await fields();
      if (after.code) {
        const code = await mailCode(cred, since);
        if (!code) return fp.human(`account: no code came to ${email} for ${login}`);
        await fp.act({ kind: "fill", value: code }, at(after.code), { goal: "type the code" });
        await submit(after.code, "submit the code");
        said = await read();
      } else if (after.passwords.length > 1)
        return fp.human(`account: the ${login} sign-up form came back: ${said.slice(0, 200)}`);
      await o.store.put(login, { ...cred, madeAt: now().toISOString() });
      if (VERIFY.test(said)) {
        const link = o.mail
          ? await o.mail.link({
              kind: "verify",
              login,
              email,
              ...(ask.company ? { company: ask.company } : {}),
              since,
            })
          : null;
        if (!link) return fp.human(`account: ${login} made, no verify mail came`);
        await fp.open(link, { allowWall: true });
        await back();
      }
      // signed in by the sign-up, else one sign-in now
      if ((await fields()).passwords.length && !(await signIn()))
        return refused("not signed in after the sign-up");
      return "made";
    };

    /** A reset by mail, once: a fresh password, stored first, set by the mailed link. */
    const reset = async (why: string): Promise<AccountOutcome> => {
      if (resetTried) return refused(why);
      resetTried = true;
      if (!o.mail) return refused(`${why}; no mail reader for a reset`);
      await back();
      const forgot = ask.forgot ? [ask.forgot] : FORGOT;
      const opened =
        (await press(forgot, "open forgot password")) ||
        ((await press(SIGN_IN, "show the sign-in form")) &&
          (await press(forgot, "open forgot password")));
      if (!opened) return refused(`${why}; no forgot-password control on ${hostOf(fp.url())}`);
      let form = await fields();
      // a click that only left the address box: its error line moved the link away (SuccessFactors 12-31), so once more
      if (form.passwords.length && (await press(forgot, "open forgot password")))
        form = await fields();
      if (form.passwords.length && fp.url() === start)
        return refused(`${why}; the forgot-password control opened nothing on ${hostOf(start)}`);
      const box = form.emails[0];
      if (!box) return refused(`${why}; no address box on the reset page`);
      const since = new Date(now().getTime() - 5_000);
      await fp.act({ kind: "fill", value: email }, at(box), { goal: "type the email" });
      await submit(box, "ask for the reset mail");
      await stopOnLock();
      const link = await o.mail.link({
        kind: "reset",
        login,
        email,
        ...(ask.company ? { company: ask.company } : {}),
        since,
      });
      if (!link) {
        // a per-company portal mails no reset for an address it does not know
        if (ask.noMailIsNone !== false && !madeTried) {
          await back();
          return make();
        }
        return refused(`${why}; no reset mail came`);
      }
      const had = await o.store.get(login);
      if (!had) return refused(`${why}; ${login} is no longer stored`);
      const cred: Credential = withPassword(had, draw());
      await o.store.put(login, cred);
      await fp.open(link, { allowWall: true });
      const page = await fields();
      const first = page.passwords[0];
      if (!first) return refused(`${why}; the reset link showed no password box`);
      await typePasswords(cred, page.passwords);
      await submit(first, "set the new password");
      await stopOnLock();
      if ((await fields()).passwords.length > 1)
        return refused(`the reset form came back: ${(await read()).slice(0, 200)}`);
      o.holds?.clear(login);
      await back();
      // the reset may sign in itself; else one sign-in with the new password
      if ((await fields()).passwords.length && !(await signIn()))
        return refused("not signed in after the reset");
      return "reset";
    };

    const stored = await o.store.get(login);
    const provider = PROVIDER_LOGIN.test(login) || !!stored?.via || GOOGLE_HOST.test(hostOf(start));
    if (provider) {
      // never a reset or a sign-up: a Google (provider) account is the person's
      if (stored && (await signIn())) return "signed-in";
      return refused("a provider login is never reset or made here");
    }
    if (stored && !same(stored.username, email))
      return fp.human(`account: ${login} is stored for another address`);
    if (!stored) return make();
    const hold = o.holds?.get(login);
    if (hold && hold.until > now().getTime())
      return reset(`held after a refused sign-in (${message(hold.error)})`);
    if (await signIn()) return "signed-in";
    return reset("the stored login was refused");
  };
}
