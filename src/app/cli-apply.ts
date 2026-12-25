/**
 * `autobrowse apply <url>`: apply to one job posting with the job-apply pack
 * (designs/2026-12-05-job-apply-pack.md). The person's agent writes the profile
 * and the answer bank; `open` in the answer is what the bank could not answer.
 */
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve as resolveFrom } from "node:path";
import type { Command } from "commander";
import { flowRunner } from "../browser/flow.js";
import type { BrowserFlow } from "../browser/flow-api.js";
import { NeedsHuman } from "../browser/session.js";
import { expandHome } from "../google/auth.js";
import { bankFrom, siteOf } from "../job-apply/index.js";
import { PROFILE, STARTER } from "../job-apply/starter.js";
import type { Settings } from "./config.js";
import { headed } from "./display.js";
import { browserOptions } from "./services-browser.js";

const HOME = "~/.config/autobrowse/job-apply";
const SENT = `${HOME}/sent.jsonl`;
const MAIL_WAIT_MS = 10 * 60_000;

type Opts = {
  init?: string;
  profile?: string;
  answers?: string;
  resume?: string;
  file?: string[];
  region?: string;
  dryRun?: boolean;
  headed?: boolean;
  again?: boolean;
  codeFile?: string;
  resumeText?: string;
  screenshot?: string;
  log?: string;
};
type Out = { status?: string; note?: string; filled?: { label: string; answer: string }[] };

// the checkout's launcher runs from the repo root: a typed path is the caller's (bin/autobrowse)
const resolve = (path: string): string =>
  resolveFrom(process.env.AUTOBROWSE_CALLER_DIR ?? process.cwd(), path);
const readJson = (path: string): unknown => JSON.parse(readFileSync(resolve(path), "utf8"));
// one posting = one key: no query, no fragment, no trailing slash
export const postingKey = (url: string): string =>
  url
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .toLowerCase();

/** The submit ledger: a posting that reached a submit click is never sent again without --again. */
export function sentBefore(file: string, key: string): string | null {
  if (!existsSync(file)) return null;
  for (const line of readFileSync(file, "utf8").split("\n").reverse()) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as { key?: string; state?: string; at?: string };
      if (r.key === key && (r.state === "submitting" || r.state === "applied"))
        return `${r.state} ${r.at ?? ""}`.trim();
    } catch {}
  }
  return null;
}
const mark = (file: string, key: string, state: string): void => {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify({ key, state, at: new Date().toISOString() })}\n`);
};

// "no answer for "A", "B [x / y]"" → the open questions
export const openOf = (message: string): string[] => {
  const at = message.indexOf("no answer for ");
  return at < 0
    ? []
    : [...message.slice(at).matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "").filter(Boolean);
};

/** `accounts code --match` words: the company, its first word, the tenant host's own parts (senders vary: dellrecruiting@, exvu.fa.sender@). */
export function mailWords(company?: string, tenant?: string): string[] {
  const words = [company, company?.split(/[\s,.']/)[0]]
    .concat((tenant ?? "").split("-").filter((w) => w.length > 2 && !/saas|prod/i.test(w)))
    .map((w) => w?.trim())
    .filter((w): w is string => !!w && !w.includes('"'));
  return [...new Set(words)];
}
export const mailMatch = (company?: string, tenant?: string): string =>
  mailWords(company, tenant).join(",");

type CodeAsk = (
  company?: string,
  since?: number,
  o?: { tenant?: string },
) => Promise<string | null>;

/** The code from the address's own mail sources (`@william_jin/autobrowse/email`); none read it, or none came: the file ask. */
export const mailFirst =
  (address: string, fallback: CodeAsk): CodeAsk =>
  async (company, since, o) => {
    if (address) {
      try {
        const mail = await import("../mail/email.js");
        if ((await mail.mailSources(address)).length)
          return await mail.emailCode(address, {
            since: new Date(since ?? Date.now() - 60_000),
            match: mailWords(company, o?.tenant),
            timeoutMs: 120_000,
          });
      } catch (e) {
        console.error(
          `mail: ${e instanceof Error ? e.message.split("\n")[0] : e}; asking for the code instead`,
        );
      }
    }
    return fallback(company, since, o);
  };

/** Waits for the person's agent to write what the site emailed (a code, a link) into the file; each ask starts empty. */
type Hint = (company?: string, since?: number, o?: { tenant?: string }) => string;
const fromFile =
  (file: string, what: string, hint?: Hint) =>
  async (company?: string, since?: number, o?: { tenant?: string }): Promise<string | null> => {
    rmSync(file, { force: true });
    console.error(
      `the site emailed ${what}: write it to ${file}${hint ? ` (${hint(company, since, o)})` : ""}`,
    );
    const end = Date.now() + MAIL_WAIT_MS;
    while (Date.now() < end) {
      const got = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
      if (got) return got;
      await new Promise((r) => setTimeout(r, 2000));
    }
    return null;
  };

// one password for every ATS account this install makes: 0600, never printed; upper, lower, digit, symbol for any policy
function atsPassword(dir: string): string {
  const file = join(dir, "ats-password");
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${randomBytes(12).toString("base64url")}Aa1!\n`, { mode: 0o600 });
  }
  return readFileSync(file, "utf8").trim();
}

/** input.applicant (job-apply/applicant.js) from this install's files: accounts.json, ats-password, mail by file. */
export function applicantFiles(
  profile: Record<string, unknown>,
  work: string,
  resumeText: string,
  codeFile: string,
) {
  const dir = expandHome(HOME);
  const file = join(dir, "accounts.json");
  const read = (): Record<string, Record<string, string>> =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return {
    email: String(profile.email ?? ""),
    password: atsPassword(dir),
    profile,
    resumeText,
    accounts: {
      has: (site: string, host: string) => !!read()[site]?.[host],
      remember: (site: string, host: string) => {
        const all = read();
        all[site] = { ...all[site], [host]: new Date().toISOString() };
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, `${JSON.stringify(all, null, 1)}\n`);
      },
    },
    mail: {
      link: fromFile(join(work, "mail-link.txt"), "a link (verify or reset)"),
      // the address's own mail sources first; else the file, with the command that reads it
      code: mailFirst(
        String(profile.email ?? ""),
        fromFile(codeFile, "a code", (company, since, o) => {
          const match = mailMatch(company, o?.tenant);
          return `autobrowse accounts code ${String(profile.email ?? "")}${since ? ` --since ${new Date(since).toISOString()}` : ""}${match ? ` --match "${match}"` : ""} --json`;
        }),
      ),
    },
  };
}

export function registerApplyCommand(program: Command, settings: Settings): void {
  program
    .command("apply [url]")
    .description(
      "Apply to one job posting (Greenhouse, Ashby, Lever, Workday, iCIMS, Oracle): fills the form from your profile and answer bank, submits once. --init writes a starter profile and bank",
    )
    .option("--init <dir>", "write profile.json and answers.json to fill in; never overwrites")
    .option("--profile <file>", "your profile.json", "profile.json")
    .option("--answers <file>", "your answers.json: [{pattern, answer, approved}]", "answers.json")
    .option("--resume <file>", "the resume PDF to upload")
    .option("--file <name=path...>", "another file a form may ask for (FILE:<name> in an answer)")
    .option("--region <us|canada|remote>", "where the job is; picks region answers (us:Yes)")
    .option("--dry-run", "fill everything, stop before submit")
    .option("--headed", "show the browser")
    .option("--again", "send to a posting the ledger says was already sent")
    .option("--code-file <path>", "where to write an emailed security code when asked")
    .option(
      "--resume-text <file>",
      "the resume as plain text, for boxes an ATS's parse leaves blank",
    )
    .option("--screenshot <path>", "a picture of the filled form or the confirmation")
    .option("--log <path>", "Ashby submit trace (JSONL), for spam-flag checks")
    .action(async (url: string | undefined, o: Opts) => {
      if (o.init) {
        const dir = resolve(o.init);
        mkdirSync(dir, { recursive: true });
        for (const [name, body] of [
          ["profile.json", PROFILE],
          ["answers.json", STARTER],
        ] as const) {
          const path = join(dir, name);
          if (existsSync(path)) console.log(`kept ${path}`);
          else {
            writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`);
            console.log(`wrote ${path}`);
          }
        }
        return;
      }
      if (!url) throw new Error("give a posting url, or --init <dir>");
      const site = siteOf(url);
      if (!site) {
        console.log(
          JSON.stringify({
            status: "no-flow",
            note: "no apply flow for this site yet: use `autobrowse explore` to fill it by hand",
          }),
        );
        process.exitCode = 2;
        return;
      }
      const key = postingKey(url);
      const sentFile = expandHome(SENT);
      const before = sentBefore(sentFile, key);
      if (before && !o.dryRun && !o.again) {
        console.log(JSON.stringify({ status: "already-sent", site: site.site, note: before }));
        process.exitCode = 1;
        return;
      }
      const profile = readJson(o.profile ?? "profile.json") as Record<string, unknown>;
      const rows = readJson(o.answers ?? "answers.json") as {
        pattern: string;
        answer?: string;
        approved?: string;
      }[];
      const files: Record<string, string> = {};
      if (o.resume) files.resume = resolve(o.resume);
      for (const pair of o.file ?? []) {
        const at = pair.indexOf("=");
        if (at > 0) files[pair.slice(0, at)] = resolve(pair.slice(at + 1));
      }
      const work = join(tmpdir(), `autobrowse-apply-${Date.now()}`);
      const screenshot = o.screenshot ? resolve(o.screenshot) : join(work, "form.png");
      mkdirSync(dirname(screenshot), { recursive: true });
      mkdirSync(work, { recursive: true });
      const codeFile = resolve(o.codeFile ?? join(work, "code.txt"));
      const input = {
        url,
        link: url,
        answers: bankFrom(rows, profile),
        region: o.region ?? String(profile.region ?? "us"),
        files,
        dryRun: !!o.dryRun,
        screenshot,
        ...(o.log ? { log: resolve(o.log) } : {}),
        beforeSubmit: async () => {
          if (!o.dryRun) mark(sentFile, key, "submitting");
        },
        fetchCode: fromFile(codeFile, "a security code"),
        applicant: applicantFiles(
          profile,
          work,
          o.resumeText ? readFileSync(resolve(o.resumeText), "utf8") : "",
          codeFile,
        ),
      };
      const runner = flowRunner(browserOptions(settings, o.headed ? headed : undefined));
      try {
        const out = (await runner.run(site.apply as BrowserFlow<typeof input, Out>, input, {
          label: `apply · ${site.site}`,
        })) as Out;
        if (!o.dryRun && out.status === "submitted") mark(sentFile, key, "applied");
        const status = o.dryRun ? "dry-run" : out.status === "submitted" ? "applied" : out.status;
        console.log(
          JSON.stringify({
            status,
            site: site.site,
            note: out.note,
            filled: out.filled ?? [],
            screenshot,
          }),
        );
        if (status !== "applied" && status !== "dry-run") process.exitCode = 1;
      } catch (e) {
        if (!(e instanceof NeedsHuman)) throw e;
        console.log(
          JSON.stringify({
            status: "needs-you",
            site: site.site,
            note: e.message,
            open: openOf(e.message),
            screenshot: e.artifacts?.screenshot ?? null,
          }),
        );
        process.exitCode = 3;
      }
    });
}
