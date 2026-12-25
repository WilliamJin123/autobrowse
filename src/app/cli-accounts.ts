/**
 * `autobrowse accounts`: which of the person's accounts is for what, and how
 * ready each is (a stored credential, a readable inbox, kept tokens). The
 * policy every signup, consent and `via` sign-in reads when nothing names an
 * account. Addresses and names only; never a value.
 */
import type { Command } from "commander";
import type { CredentialStore } from "credvault";
import {
  assignPurpose,
  DEFAULT_PURPOSE,
  IDENTITY_PROVIDERS,
  type Identity,
  type IdentityStore,
  identitySchema,
  inGroup,
  isExclusive,
  PURPOSES,
  withIdentity,
  withoutIdentity,
} from "../auth/identities.js";
import type { MailRow } from "../mail/mailbox.js";
import { mailedPassword } from "../mail/match.js";
import type { GmailState } from "../mail/migrate.js";
import type { SourceResult } from "../mail/race.js";
import { mailSpecs, parseSpec, specName } from "../mail/registry.js";
import type { MailSpec } from "../mail/source.js";
import { revokedCode } from "../oauth/core.js";
import { profileOf } from "../sites/account-policy.js";
import { gmailOAuth } from "../sites/gmail.js";
import { accountEnv } from "../sites/oauth.js";
import { bad, bold, columns, dim, good } from "../style.js";

export interface AccountsCliDeps {
  identities: IdentityStore;
  /** Unarmed: this listing reads every `<site>@<label>` credential to find the one for an address. */
  credentials: CredentialStore;
  env: (name: string) => string | undefined;
  /** Env names in hand, to find tokens kept under an account's name. */
  envNames: () => string[];
  /** The service account's Workspace domain, whose inboxes it reads; null without one. */
  workspaceDomain: string | null;
  /** Read one message's headers from the inbox; throws when it cannot (a dead token). */
  readInbox?: (inbox: string) => Promise<void>;
  push: (text: string) => Promise<void>;
  /** The code mailed to the address after `since`, its sources raced (src/mail); throws `MailMiss` after `timeoutMs`. */
  code?: (address: string, o: CodeWait) => Promise<string>;
  /** The verify link mailed to the address after `since`; throws `MailMiss` after `timeoutMs`. */
  link?: (address: string, o: LinkWait) => Promise<string>;
  /** Every source read once: the mail after `since`, and each source's result. */
  mail?: (address: string, since: Date) => Promise<{ mails: MailRow[]; sources: SourceResult[] }>;
  /** The armed store: a mailed password onto the site's credential, the old one kept as previous. */
  savePassword?: (site: string, password: string) => Promise<void>;
  /** The pre-v2 inputs `migrate-mail` reads: the raw accounts file and the old forwards. */
  legacy?: { records: () => Promise<unknown[]>; forwards: () => string };
}

export interface CodeWait {
  since: Date;
  /** Words of the asking page (the company): a mail whose sender or subject has one goes first. */
  prefer: string[];
  /** Only a mail whose sender, subject or text has one of these (the company): a shared inbox holds other runs' codes. */
  match?: readonly string[];
  timeoutMs: number;
}

export interface LinkWait {
  since: Date;
  match?: readonly string[];
  /** Only a link on this host or its subdomains. */
  host?: string;
  /** A password-reset link, not a verify one. */
  reset?: boolean;
  timeoutMs: number;
}

export interface AccountReadiness {
  address: string;
  at: Identity["at"];
  for: string[];
  /** The browser profile signed in as it: the record's, else its credential's name. */
  profile: string | null;
  /** The `<site>@<label>` credential whose username this is; null when none is stored. */
  credential: string | null;
  /** Its own mail token: kept (a consent), workspace (the service account reads it), none, or blocked. */
  token: "kept" | "workspace" | "none" | "blocked";
  /** Why no token can be made; with `token: "blocked"`. */
  tokenBlocked?: string;
  /** Its mail sources, raced for every code (`gmail-api`, `forward(<inbox>)`, `outlook-web(<profile>)`); empty: nothing reads it. */
  codes: string[];
  /** The live read failed: why (a revoked or deleted account). Absent: not tried, or it read. */
  inboxError?: string;
  /** Base names of tokens kept under this account (`YOUTUBE_REFRESH_TOKEN`). */
  tokens: string[];
}

export async function readiness(deps: AccountsCliDeps, id: Identity): Promise<AccountReadiness> {
  const suffix = accountEnv("", id.address);
  const domain = id.address.split("@")[1]?.toLowerCase() ?? "";
  const kept = Boolean(deps.env(accountEnv(gmailOAuth.refreshToken, id.address)));
  // the record's profile names its credential too (`outlook@uw`, not `microsoft@…`)
  const credential =
    (await profileOf(deps.credentials, id.at, id.address)) ??
    (id.profile ? await profileOf(deps.credentials, id.profile, id.address) : null);
  const token = kept
    ? "kept"
    : id.at === "google" && deps.workspaceDomain && domain === deps.workspaceDomain
      ? "workspace"
      : id.tokenBlocked
        ? "blocked"
        : "none";
  return {
    address: id.address,
    at: id.at,
    for: id.for,
    profile: id.profile ?? credential,
    credential,
    token,
    ...(token === "blocked" && id.tokenBlocked ? { tokenBlocked: id.tokenBlocked } : {}),
    // the sources every code read races (WA-1588)
    codes: mailSpecs(id.address, [id], {
      env: deps.env,
      workspaceDomain: deps.workspaceDomain,
    }).map(specName),
    tokens: deps
      .envNames()
      .filter((n) => n.endsWith(suffix))
      .map((n) => n.slice(0, -suffix.length))
      .sort(),
  };
}

/** One row per account: its purposes, then ✓/✗ for a login, a readable inbox, kept tokens; a fix line under the table for each ✗. */
export function formatReadiness(rows: AccountReadiness[]): string {
  if (!rows.length)
    return [
      "no accounts yet: autobrowse accounts add <address...> --for pays|default|signup|<group>",
      ...Object.entries(PURPOSES).map(([k, v]) => `  ${k.padEnd(8)} ${v}`),
      "  <group>  any other word (sends): as many accounts as you like",
    ].join("\n");
  const yes = good("✓");
  const no = bad("✗");
  // `YOUTUBE_REFRESH_TOKEN` → `youtube`: the site is what a reader looks for.
  const site = (t: string) => t.replace(/_(REFRESH|ACCESS)_TOKEN$|_TOKEN$/, "").toLowerCase();
  const table = rows.map((r) => [
    r.address,
    r.at,
    r.profile ?? "-",
    r.for.join(", ") || "(nothing)",
    r.credential ? yes : no,
    r.inboxError
      ? `${no} ${/deleted/i.test(r.inboxError) ? "deleted" : "dead"}`
      : r.token === "kept"
        ? `${yes} consent`
        : r.token === "workspace"
          ? `${yes} delegated`
          : r.token === "blocked"
            ? dim("can't")
            : no,
    // its own Gmail as the only source, and that token dead: nothing reads it
    !r.codes.length || (r.inboxError && r.codes.every((c) => c === "gmail-api"))
      ? no
      : `${yes} ${r.codes.join(", ")}`,
    r.tokens.map(site).join(", ") || "-",
  ]);
  const head = ["account", "at", "profile", "for", "login", "mail token", "codes", "tokens"];
  const text = columns([head, ...table]);
  const lines = [bold(text[0] ?? ""), ...text.slice(1)];
  const fixes: string[] = [];
  if (rows.some((r) => !r.credential))
    fixes.push(`${no} login: ${dim("autobrowse creds paste <address>")}`);
  if (rows.some((r) => (r.token === "none" && r.at === "google") || r.inboxError))
    fixes.push(
      `${no} mail token: ${dim("autobrowse site setup gmail consent --account <address> --profile <profile>")}`,
    );
  if (rows.some((r) => !r.codes.length))
    fixes.push(
      `${no} codes: ${dim("a mail token, or autobrowse accounts add <address> --mail forward:<inbox>,outlook-web:<profile>")}`,
    );
  const why = rows.filter((r) => r.tokenBlocked).map((r) => `${r.address}: ${r.tokenBlocked}`);
  if (why.length) fixes.push(dim(`no mail token can be made: ${why.join("; ")}`));
  return [...lines, ...(fixes.length ? ["", ...fixes] : [])].join("\n");
}

const READ_MS = 8_000;
/** Read the inbox once: a token that names it but no longer works is marked, not trusted. */
async function liveInbox(d: AccountsCliDeps, r: AccountReadiness): Promise<void> {
  if (!d.readInbox) return;
  const err = await Promise.race([
    d.readInbox(r.address).then(() => null),
    new Promise<null>((ok) => setTimeout(() => ok(null), READ_MS)),
  ]).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  if (err) r.inboxError = err.slice(0, 200);
}

interface AddOptions {
  for: string;
  at?: string;
  note?: string;
  profile?: string;
  tokenBlocked?: string;
  /** `outlook-web:outlook@uw,forward:x@gmail.com`; `none`: nothing reads it. */
  mail?: string;
}

/** `--mail`: comma-separated sources, raced; `none` is the empty list. */
export function parseMailList(text: string): MailSpec[] {
  const t = text.trim();
  if (t === "none" || t === "") return [];
  return t
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parseSpec);
}

/** `accounts add` on one address: purposes add up; a value given replaces; one left out stays. */
export function changedIdentity(
  had: Identity | undefined,
  address: string,
  purposes: string[],
  o: Omit<AddOptions, "for">,
): Identity {
  // a `mail` list given replaces the pre-v2 `inbox`
  const kept = o.mail !== undefined && had ? (({ inbox: _, ...r }: Identity) => r)(had) : had;
  return identitySchema.parse({
    ...kept,
    address,
    at: o.at ?? had?.at ?? "google",
    for: [...new Set([...(had?.for ?? []), ...purposes])],
    ...(o.note ? { note: o.note } : {}),
    ...(o.profile ? { profile: o.profile } : {}),
    ...(o.tokenBlocked ? { tokenBlocked: o.tokenBlocked } : {}),
    ...(o.mail !== undefined ? { mail: parseMailList(o.mail) } : {}),
  });
}

export function registerAccountsCommands(program: Command, deps: () => AccountsCliDeps): void {
  const accounts = program
    .command("accounts")
    .description(
      "Which of your accounts is for what (pays, default, signup, …): the policy every signup, consent and via sign-in reads",
    );
  accounts
    .command("list", { isDefault: true })
    .description(
      "Each account, its purposes, and how ready it is; nothing secret. --for <purpose> shows one group",
    )
    .option("--for <purpose>", "only the accounts for this (sends, pays, …)")
    .option("--json", "the rows as JSON: profile, mail token, where codes are read")
    .action(async (o: { for?: string; json?: boolean }) => {
      const d = deps();
      const all = await d.identities.list();
      const shown = o.for ? inGroup(all, o.for) : all;
      const rows = [];
      for (const id of shown) rows.push(await readiness(d, id));
      if (o.json && !rows.length) return console.log("[]");
      if (o.for && !rows.length) return console.log(`no account is for ${o.for}`);
      await Promise.all(
        rows.map((r) => (r.token === "kept" || r.token === "workspace" ? liveInbox(d, r) : null)),
      );
      if (o.json) return console.log(JSON.stringify(rows, null, 2));
      console.log(formatReadiness(rows));
      if (o.for) console.log(`${rows.length} for ${o.for}`);
    });
  accounts
    .command("add <addresses...>")
    .description(
      "Add or change accounts, several at once (a group of senders); pays, default and signup move to the account named, any other purpose is shared",
    )
    .option(
      "--for <purposes>",
      "comma-separated: pays, default, signup, or your own group word",
      "",
    )
    .option("--at <provider>", `where it signs in: ${IDENTITY_PROVIDERS.join("|")} (new: google)`)
    .option("--note <text>", "what it is, in your words")
    .option("--profile <name>", "the browser profile signed in as it (google@wren)")
    .option(
      "--token-blocked <why>",
      "no mail token can be made (a school tenant): codes by a forward",
    )
    .option(
      "--mail <sources>",
      "where its codes are read, raced, comma-separated: gmail-api, forward:<inbox>, outlook-web:<profile>; none: nothing",
    )
    .action(async (addresses: string[], o: AddOptions) => {
      const d = deps();
      const purposes = o.for
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      const sole = purposes.filter(isExclusive);
      if (sole.length && addresses.length > 1)
        throw new Error(`${sole.join(", ")} is one account's: add one address for it`);
      const bad = addresses.filter((a) => !identitySchema.shape.address.safeParse(a).success);
      if (bad.length) throw new Error(`not an email address: ${bad.join(", ")}`);
      let all = await d.identities.list();
      for (const address of addresses) {
        const had = all.find((i) => i.address.toLowerCase() === address.trim().toLowerCase());
        const id = changedIdentity(had, address, purposes, o);
        all = withIdentity(all, id);
        console.log(`${id.address}: for ${id.for.join(",") || "(nothing yet)"}`);
      }
      await d.identities.save(all);
      if (!all.some((i) => i.for.includes(DEFAULT_PURPOSE)))
        console.log(`no account is the default yet: accounts use default <address>`);
    });
  accounts
    .command("use <purpose> <address>")
    .description(
      "Give a purpose to an account already listed (pays, default and signup move from whichever had it)",
    )
    .action(async (purpose: string, address: string) => {
      const d = deps();
      await d.identities.save(assignPurpose(await d.identities.list(), purpose, address));
      console.log(`${purpose} → ${address}`);
    });
  accounts
    .command("drop <purpose> <address>")
    .description("Take one purpose off an account; the account stays")
    .action(async (purpose: string, address: string) => {
      const d = deps();
      const all = await d.identities.list();
      const id = all.find((i) => i.address.toLowerCase() === address.trim().toLowerCase());
      if (!id) throw new Error(`no account ${address}`);
      await d.identities.save(
        withIdentity(all, { ...id, for: id.for.filter((p) => p !== purpose) }),
      );
      console.log(
        `${id.address}: for ${id.for.filter((p) => p !== purpose).join(",") || "(nothing)"}`,
      );
    });
  accounts
    .command("remove <address>")
    .description(
      "Forget an account (its credential and tokens stay where they are: creds rm <address> for the credential)",
    )
    .action(async (address: string) => {
      const d = deps();
      await d.identities.save(withoutIdentity(await d.identities.list(), address));
      console.log(`removed ${address}`);
    });
  accounts
    .command("code <address>")
    .description(
      "Wait for a code mailed to the address and print it: its mail sources race (its Gmail, a forward, its signed-in mailbox); a code another run typed is skipped",
    )
    .option(
      "--since <iso>",
      "only mail after this (when the page sent the code); default 5 minutes ago",
    )
    .option(
      "--prefer <words>",
      "the asking page's words (the company), comma-separated: these first",
    )
    .option(
      "--match <words>",
      "only mail that names one of these (the company, the tenant), comma-separated: never another run's code",
    )
    .option("--timeout <s>", "give up after this many seconds", "90")
    .option("--json", "{address, code}, or {address, code: null, miss}")
    .action(
      async (
        address: string,
        o: { since?: string; prefer?: string; match?: string; timeout: string; json?: boolean },
      ) => {
        const d = deps();
        if (!d.code) throw new Error("no code reader here");
        const code = await d
          .code(address, {
            since: sinceOf(o.since),
            prefer: wordList(o.prefer).map((w) => w.toLowerCase()),
            timeoutMs: Number(o.timeout) * 1000,
            ...(o.match ? { match: wordList(o.match) } : {}),
          })
          .catch(missed);
        printFound(address, "code", code, o.json);
      },
    );
  accounts
    .command("link <address>")
    .description(
      "Wait for a verify link mailed to the address and print it: its mail sources race; a link used before is skipped",
    )
    .option("--since <iso>", "only mail after this; default 5 minutes ago")
    .option("--match <words>", "only mail that names one of these (the company), comma-separated")
    .option("--host <host>", "only a link on this host or its subdomains (myworkdayjobs.com)")
    .option("--reset", "a password-reset link, not a verify one")
    .option("--timeout <s>", "give up after this many seconds", "180")
    .option("--json", "{address, link}, or {address, link: null, miss}")
    .action(
      async (
        address: string,
        o: {
          since?: string;
          match?: string;
          host?: string;
          reset?: boolean;
          timeout: string;
          json?: boolean;
        },
      ) => {
        const d = deps();
        if (!d.link) throw new Error("no link reader here");
        const link = await d
          .link(address, {
            since: sinceOf(o.since),
            timeoutMs: Number(o.timeout) * 1000,
            ...(o.match ? { match: wordList(o.match) } : {}),
            ...(o.host ? { host: o.host } : {}),
            ...(o.reset ? { reset: true } : {}),
          })
          .catch(missed);
        printFound(address, "link", link, o.json);
      },
    );
  accounts
    .command("mailed-password <address>")
    .description(
      "Wait for a reset mail that holds the new password itself (no link: UKG), and store it on --site's credential. Prints `stored`, never the password",
    )
    .requiredOption("--site <cred>", "the credential it belongs to (saashr, ultipro@acme)")
    .option("--since <iso>", "only mail after this; default 5 minutes ago")
    .option("--match <words>", "only mail that names one of these (the company), comma-separated")
    .option("--timeout <s>", "give up after this many seconds", "180")
    .option("--json", "{address, site, stored, from, subject}, or {stored: false, miss}")
    .action(
      async (
        address: string,
        o: { site: string; since?: string; match?: string; timeout: string; json?: boolean },
      ) => {
        const d = deps();
        if (!d.mail || !d.savePassword) throw new Error("no mail reader or store here");
        const since = sinceOf(o.since);
        const ask = { since, ...(o.match ? { match: wordList(o.match) } : {}) };
        const end = Date.now() + Number(o.timeout) * 1000;
        for (;;) {
          const got = mailedPassword((await d.mail(address, since)).mails, ask);
          if (got) {
            await d.savePassword(o.site, got.password);
            const { from, subject } = got.mail;
            console.log(
              o.json
                ? JSON.stringify({ address, site: o.site, stored: true, from, subject })
                : `${o.site}: stored the password from ${from} "${subject}"`,
            );
            return;
          }
          if (Date.now() >= end) {
            const miss = `no reset mail with a password for ${address} in ${o.timeout} s`;
            console.error(miss);
            if (o.json) console.log(JSON.stringify({ address, site: o.site, stored: false, miss }));
            process.exitCode = 1;
            return;
          }
          await new Promise((r) => setTimeout(r, 10_000)); // a web inbox read takes ~14 s
        }
      },
    );
  accounts
    .command("mail <address>")
    .description(
      "The address's mail after --since from every source, as JSON (source, from, subject, text, at): for a code the matcher does not know",
    )
    .option("--since <iso>", "only mail after this; default 5 minutes ago")
    .action(async (address: string, o: { since?: string }) => {
      const d = deps();
      if (!d.mail) throw new Error("no mail reader here");
      const { mails, sources } = await d.mail(address, sinceOf(o.since));
      for (const s of sources) if (s.error) console.error(`${s.id}: ${s.error}`);
      console.log(
        JSON.stringify(
          mails.map(({ source, from, subject, text, at }) => ({ source, from, subject, text, at })),
        ),
      );
    });
  accounts
    .command("migrate-mail")
    .description(
      "Once: turn the old inbox: web field and the mailForwards setting into each account's mail list; prints the change, saves only with --write",
    )
    .option("--write", "save the accounts file (without it: a dry run)")
    .action(async (o: { write?: boolean }) => {
      const d = deps();
      if (!d.legacy) throw new Error("no accounts file here");
      const { migrateMail, mailDiff } = await import("../mail/migrate.js");
      const records = await d.legacy.records();
      const forwards = d.legacy.forwards();
      // its own Gmail reads it: a token or the Workspace, probed as `accounts list` does
      const gmail = new Map<string, GmailState>();
      for (const raw of records) {
        const id = identitySchema.parse(raw);
        const a = id.address.toLowerCase();
        const r = await readiness(d, id);
        if (r.token !== "kept" && r.token !== "workspace") continue;
        await liveInbox(d, r);
        // a gone grant only (`invalid_grant: Account has been deleted`); a network blip stays "reads"
        const dead = Boolean(r.inboxError && isGone(r.inboxError));
        if (r.inboxError) console.error(`${id.address}: its Gmail read failed: ${r.inboxError}`);
        gmail.set(a, dead ? "dead" : "reads");
      }
      const after = migrateMail(records, forwards, { gmail: (a) => gmail.get(a) ?? "none" });
      const lines = mailDiff(records, after, forwards);
      console.log(lines.length ? lines.join("\n") : "nothing to change");
      if (!o.write) return console.log(dim("dry run: --write saves it"));
      await d.identities.save(after);
      console.log(`saved ${after.length} account(s); mailForwards is no longer read`);
    });
  accounts
    .command("push")
    .description("This policy into the env store as AUTOBROWSE_ACCOUNTS, so the box follows it too")
    .action(async () => {
      const d = deps();
      const { formatIdentities } = await import("../auth/identities.js");
      const all = await d.identities.list();
      await d.push(formatIdentities(all));
      console.log(`pushed ${all.length} account(s); the box reads it on its next deploy`);
    });
}

/** The read's error names a revoked grant or a deleted account. */
export const isGone = (err: string): boolean =>
  /deleted/i.test(err) || (err.match(/\b[A-Za-z_]+\b/g) ?? []).some(revokedCode);

const wordList = (raw: string | undefined): string[] =>
  (raw ?? "")
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);

/** `MailMiss`: none came, an answer, its report kept; any other error throws. By name: no mail import at boot. */
function missed(e: unknown): { miss: string } {
  if (e instanceof Error && e.name === "MailMiss") return { miss: e.message };
  throw e;
}

/** stdout: the value, or with --json `{address, <what>}` on the last line; a miss also to stderr. */
function printFound(
  address: string,
  what: "code" | "link",
  got: string | { miss: string },
  json: boolean | undefined,
): void {
  if (typeof got === "string") {
    console.log(json ? JSON.stringify({ address, [what]: got }) : got);
    return;
  }
  console.error(got.miss);
  if (json) console.log(JSON.stringify({ address, [what]: null, miss: got.miss }));
  process.exitCode = 1;
}

/** `--since`: an ISO time; default 5 minutes ago. */
function sinceOf(raw: string | undefined): Date {
  if (!raw) return new Date(Date.now() - 5 * 60_000);
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) throw new Error(`--since: not a time: ${raw}`);
  return at;
}
