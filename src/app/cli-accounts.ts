/**
 * `autobrowse accounts`: which of the person's accounts is for what, and how
 * ready each is (a stored credential, a readable inbox, kept tokens). The
 * policy every signup, consent and `via` sign-in reads when nothing names an
 * account. Addresses and names only; never a value.
 */
import type { Command } from "commander";
import type { CredentialStore } from "credvault";
import type { Message } from "../auth/codes.js";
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
import { type InboxRoute, inboxRoute, parseForwards } from "../auth/inbox-route.js";
import { gmailOAuth } from "../sites/gmail.js";
import { accountEnv } from "../sites/oauth.js";
import { profileOf } from "../sites/wire.js";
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
  /** `MAIL_FORWARDS` as set: an address whose mail lands in another inbox. */
  forwards?: string;
  /** Read one message's headers from the inbox; throws when it cannot (a dead token). */
  readInbox?: (inbox: string) => Promise<void>;
  push: (text: string) => Promise<void>;
  /** The newest code mailed to the address after `since`, by its route; null after `timeoutMs`. */
  code?: (address: string, o: CodeWait) => Promise<string | null>;
  /** The address's mail after `since`, by its route (a forward by To, or its signed-in mailbox). */
  mail?: (address: string, since: Date) => Promise<Message[]>;
}

export interface CodeWait {
  since: Date;
  /** Words of the asking page (the company): a mail whose sender or subject has one goes first. */
  prefer: string[];
  /** Only a mail whose sender, subject or text has this (the company): a shared inbox holds other runs' codes. */
  match?: readonly string[];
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
  /** Where its emailed codes are read: its own inbox, or the inbox it forwards to (by To); null: nowhere. */
  codes: InboxRoute | null;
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
    // the route every code read takes (WA-1572)
    codes: inboxRoute(id.address, {
      env: deps.env,
      workspaceDomain: deps.workspaceDomain,
      forwards: parseForwards(deps.forwards),
      ...(id.inbox === "web" && id.profile
        ? { web: new Map([[id.address.toLowerCase(), id.profile]]) }
        : {}),
    }),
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
    !r.codes
      ? no
      : r.codes.to
        ? `${yes} → ${r.codes.read}`
        : r.inboxError
          ? no
          : `${yes} own inbox`,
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
  if (rows.some((r) => !r.codes))
    fixes.push(
      `${no} codes: ${dim('a token, or forward its mail and autobrowse settings set mailForwards "<address>=<inbox>"')}`,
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

/** `MAIL_FORWARDS`, each pair with whether its inbox reads: where codes for those addresses come from. */
async function forwardLines(d: AccountsCliDeps): Promise<string> {
  const { parseForwards } = await import("../auth/inbox-route.js");
  const pairs = [...parseForwards(d.forwards)];
  if (!pairs.length) return "";
  const read = async (inbox: string) =>
    d.readInbox
      ? await d.readInbox(inbox).then(
          () => good("✓"),
          (e: unknown) => `${bad("✗")} ${String(e instanceof Error ? e.message : e).slice(0, 80)}`,
        )
      : "";
  const rows = await Promise.all(
    pairs.map(async ([from, to]) => [
      from === "*" ? "* (any other)" : from,
      `→ ${to}`,
      await read(to),
    ]),
  );
  return [bold("mail forwards (codes read there, by To)"), ...columns(rows)].join("\n");
}

interface AddOptions {
  for: string;
  at?: string;
  note?: string;
  profile?: string;
  tokenBlocked?: string;
  inbox?: string;
}

/** `accounts add` on one address: purposes add up; a value given replaces; one left out stays. */
export function changedIdentity(
  had: Identity | undefined,
  address: string,
  purposes: string[],
  o: Omit<AddOptions, "for">,
): Identity {
  return identitySchema.parse({
    ...had,
    address,
    at: o.at ?? had?.at ?? "google",
    for: [...new Set([...(had?.for ?? []), ...purposes])],
    ...(o.note ? { note: o.note } : {}),
    ...(o.profile ? { profile: o.profile } : {}),
    ...(o.tokenBlocked ? { tokenBlocked: o.tokenBlocked } : {}),
    ...(o.inbox ? { inbox: o.inbox } : {}),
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
      const fwd = o.for ? "" : await forwardLines(d);
      if (fwd) console.log(`\n${fwd}`);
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
      "--inbox <how>",
      "web: read its codes in its signed-in mailbox (--profile; Outlook on the web), before any forward",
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
      "Wait for a code mailed to the address and print it: its route picks the inbox (a forward, a token or its signed-in mailbox); a code another run typed is skipped",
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
    .option(
      "--timeout <s>",
      "give up after this many seconds (the code read waits 90 s at most)",
      "90",
    )
    .option("--json", "{address, code} or {address, code: null}")
    .action(
      async (
        address: string,
        o: { since?: string; prefer?: string; match?: string; timeout: string; json?: boolean },
      ) => {
        const d = deps();
        if (!d.code) throw new Error("no code reader here");
        const code = await d.code(address, {
          since: sinceOf(o.since),
          prefer: (o.prefer ?? "")
            .split(",")
            .map((w) => w.trim().toLowerCase())
            .filter(Boolean),
          timeoutMs: Number(o.timeout) * 1000,
          ...(o.match
            ? {
                match: o.match
                  .split(",")
                  .map((w) => w.trim())
                  .filter(Boolean),
              }
            : {}),
        });
        if (o.json) console.log(JSON.stringify({ address, code }));
        else console.log(code ?? `no code for ${address} in ${o.timeout} s`);
        if (!code) process.exitCode = 1;
      },
    );
  accounts
    .command("mail <address>")
    .description(
      "The address's mail after --since, by its route, as JSON (from, subject, text, at): for a code extractCode does not know",
    )
    .option("--since <iso>", "only mail after this; default 5 minutes ago")
    .action(async (address: string, o: { since?: string }) => {
      const d = deps();
      if (!d.mail) throw new Error("no mail reader here");
      const rows = await d.mail(address, sinceOf(o.since));
      console.log(
        JSON.stringify(rows.map(({ from, subject, text, at }) => ({ from, subject, text, at }))),
      );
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

/** `--since`: an ISO time; default 5 minutes ago. */
function sinceOf(raw: string | undefined): Date {
  if (!raw) return new Date(Date.now() - 5 * 60_000);
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) throw new Error(`--since: not a time: ${raw}`);
  return at;
}
