/**
 * `autobrowse creds …`, `autobrowse login <site>`, `autobrowse mfa totp
 * <site>`: the credential ladder from the terminal. Values arrive on
 * stdin, never as arguments (argv is visible to every process).
 */

import { existsSync, readFileSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Command } from "commander";
import { type Credential, credentialSchema } from "credvault";
import { accountsOn, formatAccounts, pickAccount, platformOf } from "../auth/accounts.js";
import { accountSite } from "../auth/identities.js";
import {
  enrollPasskeyFlow,
  enrollTotpFlow,
  ingest,
  isProvider,
  PROVIDERS,
  parseCredentialLines,
  pasteCredential,
  provePasswordFlow,
  resolveLogin,
  rotatePasswordFlow,
  SITE_LOGINS,
  sealRecoveryCodesFlow,
  takeFile,
  viaLogin,
} from "../auth/index.js";
import { type LinkField, linkLabel, linkTtl, mintCredentialLink } from "../auth/link.js";
import { EMAIL_CODE, fileSignInHolds, liftHolds } from "../auth/login.js";
import { withPassword } from "../auth/password.js";
import { changeLogins, dropRole, giveRole, keyFor } from "../auth/roles.js";
import { signsInVia } from "../auth/sign-in-via.js";
import { defineFlow, type FlowPage, flowRunner } from "../browser/flow.js";
import { looksLikeWall } from "../browser/session.js";
import { envFileSink } from "../deps/sink.js";
import { expandHome } from "../google/auth.js";

/** A link's life unopened (William, 2026-11-06: the Worker's 10 min too short). */
const LINK_TTL_S = 15 * 60;

import { runLeg } from "../engine/leg.js";
import { accent, bad, columns, dim, good } from "../style.js";
import { CLIPBOARD_MS, macClipboard, pasteboard } from "./cli-env.js";
import { group } from "./cli-groups.js";
import { type KeysCliDeps, registerKeyCommands } from "./cli-keys.js";
import { credLinkUrl, type Settings } from "./config.js";
import { headed } from "./display.js";
import { askLine, askSecret, askSecretTwice } from "./prompt.js";
import { browserFor, browserOptions, captchaFor } from "./services-browser.js";
import { keyStoreFor, projectKeysFor, sinkFor } from "./services-keys.js";
import { gmailFor } from "./services-reach.js";
import { devicesFor, loginFor } from "./services-signin.js";
import { auditFor, credentialsFor, screensFor } from "./services-state.js";
import { loginCipher, vaultFor } from "./services-vault.js";

/** `william@wrenautomation.com` → `w***@wrenautomation.com`: whose, without the address in a log. */
const maskAddress = (u: string) => u.replace(/^(.)[^@]*@/, "$1***@");
/** The fields alone, without the store's mark of what was read. */
const plain = (c: Credential) => JSON.parse(JSON.stringify(c)) as Credential;
/** Read at use: the repo's sign-in walks and data logins join `SITE_LOGINS` at boot, after import. */
const knownSites = () =>
  `one of ${SITE_LOGINS.map((s) => s.site).join(", ")}, <site>@<label> for a second account, or an address (will@a.com) for its own Google account`;

/** A site name (or `site@account`) as a login, or a clear error. */
function loginNamed(site: string) {
  const login = resolveLogin(SITE_LOGINS, site);
  if (!login) throw new Error(`unknown site ${site}; ${knownSites()}`);
  return login;
}

/** A known site's login, or the provider path for any site whose stored credential says `via`. */
async function loginOrVia(settings: Settings, site: string) {
  const known = resolveLogin(SITE_LOGINS, site);
  if (known) return known;
  const cred = await credentialsFor(settings).get(site);
  if (cred?.via) return viaLogin(site, cred);
  throw new Error(
    `unknown site ${site}; ${knownSites()}, or store a provider sign-in first: \`autobrowse creds via ${site} google --url <its login page>\``,
  );
}

/** The clipboard as one password: its line end trimmed, more than one line refused. */
function oneLine(text: string): string {
  const v = text.replace(/\r?\n$/, "");
  if (!v) throw new Error("the clipboard is empty");
  if (/[\r\n]/.test(v))
    throw new Error("the clipboard holds more than one line; copy just the password");
  return v;
}

/** `creds link --text`: the link to the paired phone; one login: its emailed code follows. */
async function textLink(
  settings: Settings,
  link: string,
  one: { site: string; cred: Credential } | null,
): Promise<void> {
  const [{ codesFor, gmailFor, phoneFor }, { phoneNotifier }, { codeAfterLink, codeText }] =
    await Promise.all([
      import("./services.js"),
      import("../devices/phone.js"),
      import("../auth/link-code.js"),
    ]);
  const phone = phoneFor(settings);
  if (!phone) throw new Error("--text: no paired phone (PHONE_NUMBER)");
  const text = phoneNotifier(phone);
  const since = new Date();
  await text(`${one ? `${one.site} sign-in` : "Your logins"}, one-time link: ${link}`);
  console.log("link sent to the phone");
  if (!one) return;
  const site = one.site.split("@")[0] ?? one.site;
  const inbox = one.cred.codesInbox ?? one.cred.username;
  console.log(`waiting up to 10 min for ${site}'s code to ${inbox}`);
  const got = await codeAfterLink({
    source: codesFor(settings, gmailFor(settings)),
    cred: one.cred,
    site,
    since,
    windowMs: 10 * 60_000,
  });
  await text(codeText(site, inbox, got));
  console.log("code" in got ? "code sent to the phone" : codeText(site, inbox, got));
}

export function registerAuthCommands(
  program: Command,
  settings: Settings,
  /** Starts a run on the worker (`autobrowse run`); `creds key rotate` uses it. */
  start?: KeysCliDeps["start"],
): void {
  program
    .command("setup")
    .description(
      "Ask once for what the tier needs and is missing (model, your accounts, codes, Restate); secrets stored sealed",
    )
    .option("--tier <n>", "0 public pages, no keys; 1 + model and your accounts; 2 + durable runs")
    .option("--all", "ask for every known site in turn (an operator's roster); implies tier 1")
    .action(async (o: { tier?: string; all?: boolean }) => {
      const { createInterface } = await import("node:readline/promises");
      const { runSetup, terminalPrompter } = await import("./setup.js");
      const tier = o.tier === undefined ? (o.all ? 1 : undefined) : Number(o.tier);
      if (tier !== undefined && tier !== 0 && tier !== 1 && tier !== 2)
        throw new Error("--tier is 0, 1 or 2");
      const onPath = (bin: string) =>
        (process.env.PATH ?? "").split(":").some((d) => d && existsSync(join(d, bin)));
      const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
      try {
        await runSetup(
          terminalPrompter(rl, process.stdout),
          credentialsFor(settings),
          SITE_LOGINS,
          {
            ...(tier === undefined ? {} : { tier }),
            all: o.all ?? false,
            devices: devicesFor(settings),
            env: envFileSink(expandHome(settings.envFile)),
            set: {
              llm:
                settings.llmProvider === "claude-code" ||
                (settings.llmProvider === "anthropic" && !!settings.anthropicApiKey) ||
                (settings.llmProvider === "openai" && !!settings.openaiApiKey) ||
                settings.llmProvider === "cohere",
              codesInbox: !!settings.codesInbox,
              phone: !!settings.phoneNumber,
            },
            has: onPath,
            mac: process.platform === "darwin",
          },
        );
      } finally {
        rl.close();
      }
    });

  const creds = program.command("creds").description("Site credentials for automated sign-in");
  /** The key a name means; a removed login's old key is the name itself. */
  const storedKey = async (name: string) =>
    (await credentialsFor(settings, { armed: false }).keyOf(accountSite(name))) ??
    accountSite(name);
  registerKeyCommands(creds, settings, {
    keys: () => keyStoreFor(settings),
    env: () => sinkFor(settings),
    project: (vendors, o) => projectKeysFor(settings)(vendors, o),
    audit: () => auditFor(settings),
    ...(start ? { start } : {}),
  });
  /** The browser profile carries the sign-in: it moves with the key, unless a browser has it open. */
  const moveProfile = (from: string, to: string): string => {
    const dir = expandHome(settings.profilesDir);
    const [oldDir, newDir] = [join(dir, from), join(dir, to)];
    if (!existsSync(oldDir)) return "";
    if (existsSync(newDir)) return `; its profile stays (${to} has one)`;
    if (existsSync(join(oldDir, "SingletonLock")))
      return `; its profile stays (a browser has it open: autobrowse creds rename ${from} ${to} after)`;
    renameSync(oldDir, newDir);
    return ", profile too";
  };
  creds
    .command("set <site>")
    .description(
      'Store a credential: stdin JSON {"username","password","totpSecret"?,"codesInbox"?}, or --username with the password from --clipboard or a hidden prompt',
    )
    .option(
      "--username <name>",
      "the sign-in name; the password comes from --clipboard or a hidden prompt",
    )
    .option("--clipboard", "the password is on the clipboard (never shown)")
    .action(async (siteArg: string, o: { username?: string; clipboard?: boolean }) => {
      const site = accountSite(siteArg);
      // A terminal has no JSON to pipe: reading fd 0 there fails with EAGAIN.
      // A terminal with no --username: ask it out loud, then the password hidden.
      const username =
        o.username ??
        (process.stdin.isTTY ? (await askLine("username: ")).trim() || undefined : undefined);
      const raw = username
        ? {
            username,
            password: o.clipboard ? oneLine(await pasteboard()) : await askSecret("password: "),
          }
        : process.stdin.isTTY
          ? (() => {
              throw new Error("no username: give --username, or type one at the prompt");
            })()
          : JSON.parse(readFileSync(0, "utf8"));
      const parsed = credentialSchema.safeParse(raw);
      if (!parsed.success) {
        for (const i of parsed.error.issues) console.error(`${i.path.join(".")}: ${i.message}`);
        process.exitCode = 1;
        return;
      }
      const store = credentialsFor(settings);
      const had = await store.get(site);
      // A password joins the account's other ways in (its provider, passkeys); it does not replace them.
      await store.put(
        site,
        {
          ...parsed.data,
          ...(had?.via && !raw.via
            ? { via: had.via, codesInbox: parsed.data.codesInbox ?? had.codesInbox ?? had.username }
            : {}),
          ...(had?.passkeys.length && !raw.passkeys ? { passkeys: had.passkeys } : {}),
        },
        { replace: true },
      );
      console.log(
        `stored credential for ${site}${had?.via && !raw.via ? ` (still signs in via ${had.via} too; the password goes first)` : ""}`,
      );
    });
  creds
    .command("via <site> <provider>")
    .description(
      `The site signs in through a provider's button ("Continue with Google"): no password of its own; the provider's stored credential does the work. Providers: ${PROVIDERS.join(", ")}; or ${EMAIL_CODE} (no password: the site emails a code to --account each time)`,
    )
    .option("--url <url>", "the site's login page (needed for a site autobrowse has no spec for)")
    .option(
      "--account <email>",
      "which account at the provider (default: your account for --for, else the stored one)",
    )
    .option(
      "--for <purpose>",
      "pick the account by purpose (autobrowse accounts): pays, default, …",
    )
    .action(
      async (
        site: string,
        provider: string,
        o: { url?: string; account?: string; for?: string },
      ) => {
        if (provider === EMAIL_CODE) {
          if (!o.account || !o.url)
            throw new Error(
              `via ${EMAIL_CODE} needs --account <the address> and --url <the login page>`,
            );
          const store = credentialsFor(settings);
          const had = await store.get(site);
          await store.put(
            site,
            signsInVia(had, { via: EMAIL_CODE, address: o.account, url: o.url }),
          );
          console.log(`${site} signs in with a code emailed to ${o.account} at ${o.url}`);
          return;
        }
        if (!isProvider(provider))
          throw new Error(`unknown provider ${provider}; ${PROVIDERS.join(", ")} or ${EMAIL_CODE}`);
        const store = credentialsFor(settings);
        const providerCred = await store.get(provider);
        if (!providerCred)
          throw new Error(
            `store the ${provider} credential first: autobrowse creds set ${provider}`,
          );
        let account = o.account;
        if (!account && (provider === "google" || provider === "microsoft")) {
          const { identityAt } = await import("../auth/identities.js");
          const { identitiesFor } = await import("./services.js");
          const all = await identitiesFor(settings).list();
          // Only a policy pick when one names the purpose; without --for the stored credential stands.
          account = o.for ? identityAt(all, provider, o.for)?.address : undefined;
          if (o.for && !account)
            throw new Error(`no ${provider} account for ${o.for}: autobrowse accounts`);
        }
        const address = account ?? providerCred.username;
        const had = await store.get(site);
        await store.put(site, signsInVia(had, { via: provider, address, url: o.url }));
        console.log(
          `${site} signs in via ${provider}${o.url ? ` at ${o.url}` : ""}${had?.password ? " (its password goes first)" : ""}`,
        );
      },
    );
  creds
    .command("rename <from> <to>")
    .description(
      "Move an account to a clearer name (google@google@wj.dev → google@wj.dev): its credential and its signed-in browser profile; the old name is kept in history",
    )
    .action(async (fromArg: string, toArg: string) => {
      const [from, to] = [accountSite(fromArg), accountSite(toArg)];
      const store = credentialsFor(settings, { armed: false });
      const key = (await store.keyOf(from)) ?? from;
      const cred = await store.stored.get(key);
      if (!cred) throw new Error(`no credential stored for ${from}`);
      if (await store.get(to))
        throw new Error(`${to} is taken: \`creds same ${to} ${from}\` merges them`);
      await changeLogins(store.stored, [
        { site: keyFor(to), cred },
        { site: key, cred: null, was: cred },
      ]);
      console.log(
        `${from} is now ${to}${moveProfile(from, to)}; creds history ${from} keeps the old one`,
      );
    });
  creds
    .command("fork <from> <to>")
    .description(
      "Copy a shared login to its own name (ultipro → ultipro@<company>, careers 12-10 D2): one company's account keeps signing in, and a reset there never touches another. Refuses a taken name; prints lengths, never a value",
    )
    .action(async (fromArg: string, toArg: string) => {
      const [from, to] = [accountSite(fromArg), accountSite(toArg)];
      const store = credentialsFor(settings);
      const cred = await store.get(from);
      if (!cred) throw new Error(`no credential stored for ${from}`);
      if (await store.get(to)) throw new Error(`${to} is taken; nothing copied`);
      await store.put(to, { ...cred, roles: [] });
      const back = await store.get(to);
      if (!back || back.username !== cred.username || back.password !== cred.password)
        throw new Error(`${to} did not read back as ${from}'s copy`);
      console.log(
        `${to}: copied from ${from} (password ${back.password?.length ?? 0} characters, the same as ${from}'s)`,
      );
    });
  creds
    .command("same <site> <other>")
    .description(
      "Two stored entries are one account (github and github@jinwi): other's ways in (password, authenticator, passkeys) join site's, and other is removed (kept in history). The password goes first, the provider second",
    )
    .action(async (siteArg: string, otherArg: string) => {
      const site = accountSite(siteArg);
      const other = accountSite(otherArg);
      const store = credentialsFor(settings, { armed: false });
      const key = (await store.keyOf(site)) ?? site;
      const otherKey = (await store.keyOf(other)) ?? other;
      const [a, b] = [await store.stored.get(key), await store.stored.get(otherKey)];
      if (!a || !b) throw new Error(`both need a stored credential: ${!a ? site : other}`);
      // Two passwords that differ: one is stale, and which is not ours to guess.
      if (a.password && b.password && a.password !== b.password)
        throw new Error(
          `${site} and ${other} hold different passwords: set the current one on both (creds password), then merge`,
        );
      const own = a.password ? a : b.password ? b : a;
      const via = a.via ?? b.via;
      const address = [a, b].find((c) => c.via)?.username;
      // What only the other holds (its url, when it was made) comes along; site's own wins.
      const rest = own === a ? b : a;
      const merged = {
        ...a, // what was read under this name, so the store knows what changes
        ...plain(rest),
        ...plain(own),
        roles: [...new Set([...(a.roles ?? []), ...(b.roles ?? [])])],
        username: own.password ? own.username : a.username,
        ...(via ? { via } : {}),
        ...(address && own.password ? { codesInbox: own.codesInbox ?? address } : {}),
        totpSecret: a.totpSecret ?? b.totpSecret,
        recoveryCodes: a.recoveryCodes.length ? a.recoveryCodes : b.recoveryCodes,
        passkeys: [...a.passkeys, ...b.passkeys],
      };
      await changeLogins(store.stored, [
        { site: key, cred: merged },
        { site: otherKey, cred: null, was: b },
      ]);
      const ways = [
        own.password && "password",
        via && `via ${via}`,
        (a.passkeys.length || b.passkeys.length) && "passkey",
      ].filter(Boolean);
      console.log(
        `${site}: one account, signs in by ${ways.join(", then ")}; ${other} removed (creds history ${other} keeps it)`,
      );
    });
  creds
    .command("made <site>")
    .description(
      "The account behind a minted signup credential exists now (you finished the signup by hand): `needs` stops asking for it",
    )
    .action(async (siteArg: string) => {
      const site = accountSite(siteArg);
      const store = credentialsFor(settings);
      const cred = await store.get(site);
      if (!cred)
        throw new Error(`no credential stored for ${site}: autobrowse signup ${site} first`);
      await store.put(site, { ...cred, madeAt: new Date().toISOString() });
      console.log(`${site}: marked made; copied to the store`);
    });
  creds
    .command("detail <site> [name] [value]")
    .description(
      'A fixed fact the site asks for besides the login (memberNumber, deliveryPostal, warehouse): set it with a value, print it without, list the names with no name; `place{secret:"<site>.<name>"}` types it on the site\'s own pages',
    )
    .option("--drop", "remove the named detail")
    .action(
      async (
        siteArg: string,
        name: string | undefined,
        value: string | undefined,
        o: { drop?: boolean },
      ) => {
        const site = accountSite(siteArg);
        const store = credentialsFor(settings);
        const cred = await store.get(site);
        if (!cred) throw new Error(`no credential stored for ${site}`);
        const details = cred.details ?? {};
        if (!name) {
          const names = Object.keys(details);
          console.log(names.length ? names.join("\n") : `${site}: no details`);
          return;
        }
        if (o.drop) {
          if (!(name in details)) throw new Error(`${site} has no detail ${name}`);
          const { [name]: _, ...rest } = details;
          await store.put(site, { ...cred, details: rest });
          console.log(`${site}: ${name} dropped; copied to the store`);
          return;
        }
        if (value === undefined) {
          const held = details[name];
          if (!held) throw new Error(`${site} has no detail ${name}`);
          console.log(held);
          return;
        }
        await store.put(site, { ...cred, details: { ...details, [name]: value } });
        console.log(
          `${site}: ${name} ${name in details ? "replaced" : "set"}; copied to the store`,
        );
      },
    );
  // the refusal that set a hold was on the old value
  const lifted = (site: string, cred: Parameters<typeof liftHolds>[2], old?: string) => {
    const names = liftHolds(fileSignInHolds(expandHome(settings.signInHoldsFile)), site, cred, old);
    if (names.length) console.log(`${site}: sign-in hold lifted (${names.join(", ")})`);
  };
  creds
    .command("username <site> <name>")
    .description(
      "The site signs in with a handle, not the address (npm): the stored username becomes it, and codes are still read from the address's inbox",
    )
    .action(async (siteArg: string, name: string) => {
      const site = accountSite(siteArg);
      const store = credentialsFor(settings);
      const cred = await store.get(site);
      if (!cred) throw new Error(`no credential stored for ${site}`);
      // a handle-to-handle rename (x) has no inbox to keep: codesInbox stays unset
      const inbox = cred.codesInbox ?? (cred.username.includes("@") ? cred.username : undefined);
      await store.put(site, { ...cred, username: name, ...(inbox ? { codesInbox: inbox } : {}) });
      console.log(`${site}: signs in as ${name}; codes still from its inbox; copied to the store`);
      lifted(site, { ...cred, username: name }, cred.username);
    });
  creds
    .command("address <site> <address>")
    .description(
      "The account's sign-in address changed on the site: the stored username follows it, and its codes are read from that inbox",
    )
    .action(async (siteArg: string, address: string) => {
      const site = accountSite(siteArg);
      const store = credentialsFor(settings);
      const cred = await store.get(site);
      if (!cred) throw new Error(`no credential stored for ${site}`);
      await store.put(site, { ...cred, username: address, codesInbox: address });
      console.log(`${site}: username and codes inbox set; copied to the store`);
      lifted(site, { ...cred, username: address }, cred.username);
    });
  creds
    .command("rotate <site>")
    .description(
      "Change the site's password on the site itself: a new random one, or --ask to type it here. Both passwords stay stored until a sign-in in a clean browser proves which one works; run again to repeat that check. Nothing printed",
    )
    .option("--headed", "show the browser")
    .option(
      "--ask",
      "type the new password on this terminal (twice, never echoed) instead of drawing one",
    )
    .action(async (siteArg: string, o: { headed?: boolean; ask?: boolean }) => {
      const site = accountSite(siteArg);
      const login = loginNamed(site);
      const store = credentialsFor(settings);
      const credName = login.credential ?? site;
      // A change with no proof yet: check that one, never start a second.
      const had = await store.get(credName);
      const pending = !!had?.tryingPassword;
      // Asked for before the browser opens, so a typo costs nothing.
      const chosen = o.ask && !pending ? await askSecretTwice(`new password for ${site}`) : null;
      const deps = {
        login: loginFor(settings, gmailFor(settings)),
        captcha: captchaFor(settings),
      };
      if (!pending) {
        const runner = flowRunner(browserOptions(settings, o.headed ? headed : undefined), deps);
        const flow = rotatePasswordFlow(login, store, chosen ? () => chosen : undefined);
        console.log(await runner.run(flow, undefined));
      }
      // The proof: a browser with no session, so the site has to take a password.
      const { signIns: _s, ...clean } = await browserFor(
        settings,
        site,
        o.headed ? headed : undefined,
      );
      const prover = flowRunner({ ...clean, scratch: { cookies: [], origins: [] } }, deps);
      const why = await prover.run(provePasswordFlow({ ...login, site }), undefined).then(
        () => null,
        (err: unknown) => (err instanceof Error ? err.message : String(err)),
      );
      const now = await store.get(credName);
      if (now?.tryingPassword) {
        console.log(
          bad(
            `${credName}: not proven yet, both passwords kept${why ? ` (${why})` : ""}. The next sign-in that types one settles it; to check now: autobrowse creds rotate ${site} --headed`,
          ),
        );
        process.exitCode = 1;
      } else
        console.log(
          now && now.password !== had?.password
            ? good(`${credName}: the new password signs in; the old one is kept as previous`)
            : bad(`${credName}: the site still takes the old password; the new one is dropped`),
        );
    });
  creds
    .command("password <site> [account]")
    .description(
      "The password changed on the site (you changed it by hand): type it here, twice, never echoed; only the store is touched, no browser. Several accounts on the site: name one (role or username)",
    )
    .action(async (given: string, account?: string) => {
      const store = credentialsFor(settings);
      const site = await pickAccount(credentialsFor(settings, { armed: false }), given, account);
      const cred = await store.get(site);
      if (!cred) throw new Error(`no credential stored for ${site}`);
      // the site's own password (a reset mail's temp one can be 8 chars): no length floor
      const next = await askSecretTwice(`password for ${site}`, { minLength: 1 });
      await store.put(site, withPassword(cred, next));
      console.log(`${site}: stored; copied to the store`);
      lifted(site, cred);
    });
  creds
    .command("copy <site> [account]")
    .description(
      "One field of a stored credential onto the clipboard (emptied after 5 minutes); nothing is ever printed. Several accounts on the site: name one (role, username, or part of it); `creds list <site>` shows them",
    )
    .option(
      "--field <what>",
      "password | username | totp | recovery | previous | trying",
      "password",
    )
    .action(async (given: string, account: string | undefined, o: { field: string }) => {
      const site = await pickAccount(credentialsFor(settings, { armed: false }), given, account);
      const cred = await credentialsFor(settings).get(site);
      if (!cred) throw new Error(`no credential stored for ${site}`);
      const fields: Record<string, string | undefined> = {
        password: cred.password,
        username: cred.username,
        totp: cred.totpSecret,
        recovery: cred.recoveryCodes.join("\n") || undefined,
        previous: cred.previousPassword,
        trying: cred.tryingPassword,
      };
      if (!(o.field in fields))
        throw new Error(`no field ${o.field}: ${Object.keys(fields).join(" | ")}`);
      const value = fields[o.field];
      if (!value) throw new Error(`${site} has no ${o.field} stored`);
      await macClipboard(value, CLIPBOARD_MS);
      console.log(
        `${site} (${cred.username}) ${o.field} is on the clipboard for ${CLIPBOARD_MS / 60_000} min`,
      );
    });
  creds
    .command("link [logins...]")
    .description(
      "A one-time link to stored logins (site or site:account) and env keys (--keys): one Copy button per field, dead after one reveal or its TTL. Needs Wren's sign-in unless --open (for someone outside Wren). Only the link is printed",
    )
    .option(
      "--keys <names>",
      "env keys to add, comma separated (DYNADOT_API_KEY,DYNADOT_API_SECRET)",
    )
    .option("--open", "no sign-in: anyone holding the link opens it once (default TTL 24h)")
    .option("--ttl <time>", "dies unopened after 15m, 24h, 7d (default 15m, open 24h)")
    .option("--label <text>", "what the page names before Reveal (default: what's inside)")
    .option(
      "--text",
      "send the link to the paired phone, not here; one login: then text its emailed sign-in code (10 min)",
    )
    .action(
      async (
        given: string[],
        o: { keys?: string; open?: boolean; ttl?: string; label?: string; text?: boolean },
      ) => {
        if (!settings.credLinkSecret)
          throw new Error("no CRED_LINK_SECRET in the env (wren deploy/phone.md)");
        const keys = (o.keys ?? "")
          .split(",")
          .map((n) => n.trim())
          .filter(Boolean);
        if (!given.length && !keys.length) throw new Error("name a login or --keys");
        const many = given.length + keys.length > 1;
        const fields: LinkField[] = [];
        const uses: { credential: string; site: string; field: "password" | "secret" }[] = [];
        const creds: { site: string; cred: Credential }[] = [];
        for (const item of given) {
          const [siteArg, account] = item.split(":") as [string, string | undefined];
          const site = await pickAccount(
            credentialsFor(settings, { armed: false }),
            siteArg,
            account,
          );
          const cred = await credentialsFor(settings).get(site);
          if (!cred?.password) throw new Error(`${site} has no password stored`);
          creds.push({ site, cred });
          const pre = many ? `${site} ` : "";
          fields.push(
            { name: `${pre}username`, value: cred.username },
            { name: `${pre}password`, value: cred.password },
          );
          uses.push({ credential: site, site, field: "password" });
        }
        for (const name of keys) {
          const value = process.env[name];
          if (!value) throw new Error(`${name} is not in the env`);
          fields.push({ name, value });
          uses.push({ credential: `env:${name}`, site: "env", field: "secret" });
        }
        const link = await mintCredentialLink(
          credLinkUrl(settings),
          settings.credLinkSecret,
          { label: linkLabel(o.label ? [o.label] : [...given, ...keys]), fields },
          { open: o.open, ttl: o.ttl ? linkTtl(o.ttl) : o.open ? 86_400 : LINK_TTL_S },
        );
        const at = new Date().toISOString();
        for (const u of uses)
          await auditFor(settings).record({
            at,
            ...u,
            url: `${credLinkUrl(settings)}/links`,
            by: o.open ? "creds link --open" : "creds link",
            allowed: true,
          });
        if (!o.text) return console.log(link);
        await textLink(
          settings,
          link,
          creds.length === 1 && !keys.length ? (creds[0] ?? null) : null,
        );
      },
    );
  creds
    .command("paste <site>")
    .description(
      "Store what is on the clipboard: `email password [authenticator key]`; the clipboard is emptied after",
    )
    .action(async (siteArg: string) => {
      const site = accountSite(siteArg);
      await pasteCredential(credentialsFor(settings), site);
      console.log(`stored: ${site} (clipboard emptied)`);
    });
  creds
    .command("import <file>")
    .description(
      "Store every line of a scratch file (`site email password [authenticator key]`), then shred the file",
    )
    .action(async (file: string) => {
      const lines = parseCredentialLines(takeFile(file));
      console.log(`stored: ${(await ingest(credentialsFor(settings), lines)).join(", ")}`);
    });
  creds
    .command("push [sites...]")
    .description(
      "Send the logins S3 did not take yet (writes go there on their own; `autobrowse doctor` counts the rest). A named site: this machine's login wins over another machine's change (its history keeps that one)",
    )
    .action(async (siteArgs: string[]) => {
      const vault = vaultFor(settings);
      const store = credentialsFor(settings, { armed: false });
      const sites: string[] = [];
      for (const arg of siteArgs) {
        const key = await store.keyOf(accountSite(arg));
        if (!key) throw new Error(`no credential stored here for ${arg}`);
        sites.push(key);
      }
      const waits = new Set(vault.status().waiting.flatMap((w) => w.sites));
      const asked = sites.length ? sites : [...waits];
      if (!asked.length) return console.log("nothing is waiting: S3 has every login");
      const sent = await vault.share(sites.length ? { sites } : {});
      for (const site of sent) console.log(`in S3: ${site}`);
      const left = asked.filter((site) => !sent.includes(site)).length;
      if (left) {
        console.log(`${left} not sent (why is above)`);
        process.exitCode = 1;
      }
    });
  creds
    .command("pull [sites...]")
    .description(
      "The logins in S3 into this machine's sealed copy (reads fill it on their own; this is for going offline). A login changed here and not sent yet is kept unless --overwrite",
    )
    .option("--overwrite", "give up this machine's unsent change (the history keeps it)")
    .action(async (siteArgs: string[], o: { overwrite?: boolean }) => {
      const store = credentialsFor(settings, { armed: false });
      const sites: string[] = [];
      for (const arg of siteArgs)
        sites.push((await store.keyOf(accountSite(arg))) ?? accountSite(arg));
      const r = await vaultFor(settings).take({
        ...(sites.length ? { sites } : {}),
        ...(o.overwrite ? { overwrite: true } : {}),
      });
      if (r.written.length)
        console.log(
          r.written.length > 20
            ? `pulled ${r.written.length} logins`
            : `pulled ${r.written.join(", ")}`,
        );
      if (r.kept.length)
        console.log(
          `kept, changed here and not sent (--overwrite gives it up): ${r.kept.join(", ")}`,
        );
      if (!r.written.length && !r.kept.length) console.log("nothing in S3");
    });
  creds
    .command("history <site>")
    .description(
      "Every state the site's credential has had (a version per change, the last 100): when, whose, which fields changed; never values",
    )
    .action(async (siteArg: string) => {
      const site = await storedKey(siteArg);
      const versions = await vaultFor(settings).versions(site);
      if (!versions.length) console.log(`no history for ${site} yet (it starts at the next write)`);
      for (const v of versions)
        console.log(
          `${v.version}\t${v.at ?? "?"}\t${maskAddress(v.username)}\t${v.changed.join(", ")}`,
        );
    });
  creds
    .command("restore <site> <version>")
    .description(
      "Put a kept version of the site's credential back (itself a new version, so it can be undone too); shows what would change, --yes writes",
    )
    .option("--yes", "write it")
    .action(async (siteArg: string, version: string, o: { yes?: boolean }) => {
      const site = await storedKey(siteArg);
      const { changedFields } = await import("credvault");
      const n = Number(version);
      if (!Number.isInteger(n) || n < 1)
        throw new Error(`a version is a number (creds history ${site})`);
      const vault = vaultFor(settings);
      const kept = await vault.version(site, n);
      if (!kept) throw new Error(`${site} has no version ${n} (creds history ${site})`);
      const now = await credentialsFor(settings, { armed: false }).stored.get(site);
      const changes = now ? changedFields(now, kept) : ["all"];
      if (!changes.length) return console.log(`${site} already is version ${n}`);
      console.log(`${site} → version ${n} (${maskAddress(kept.username)}): ${changes.join(", ")}`);
      if (!o.yes) return console.log("nothing written; --yes to write");
      await vault.restore(site, n);
      console.log("restored");
    });
  creds
    .command("rollback [save]")
    .description(
      "Put ALL logins back as they were at an old save (30 days are kept; the histories stay). Alone: lists the saves. With one: shows which logins change, --yes writes",
    )
    .option("--yes", "write it")
    .action(async (save: string | undefined, o: { yes?: boolean }) => {
      const vault = vaultFor(settings);
      if (!save) {
        for (const v of (await vault.fileVersions()).slice(0, 50))
          console.log(`${v.id}\t${v.at ?? "?"}\t${Math.ceil(v.bytes / 1024)} KB`);
        return;
      }
      const r = await vault.rollback(save, o.yes ? { yes: true } : {});
      for (const c of r.changes) console.log(`${c.site}: ${c.fields.join(", ")}`);
      console.log(
        r.written
          ? `rolled back: ${r.changes.length} logins changed`
          : r.changes.length
            ? "nothing written; --yes to write"
            : "the logins already are as they were then",
      );
    });
  creds
    .command("init")
    .description(
      "Make the login file in LOGINS_BUCKET from the logins on this machine: once per owner, or when the bucket is gone; refused when there is one",
    )
    .action(async () => {
      const vault = vaultFor(settings);
      // This machine has had the file before: it goes back as it is here, history and all.
      const held = vault.status().logins;
      if (held) {
        await vault.init();
        console.log(`made: ${held} logins, from the copy here`);
        return;
      }
      const { fileCredentials } = await import("credvault");
      const here = fileCredentials(settings.credentialsFile, loginCipher(settings));
      const logins: Record<string, Credential> = {};
      for (const site of await here.list()) {
        const cred = await here.get(site);
        if (cred) logins[site] = cred;
      }
      await vault.init({ logins });
      console.log(`made: ${Object.keys(logins).length} logins`);
    });
  creds
    .command("rm <site>")
    .description(
      "Forget a stored credential, here and in S3 (an address means its Google account); its history stays, so `creds restore` brings it back",
    )
    .action(async (siteArg: string) => {
      const site = accountSite(siteArg);
      const store = credentialsFor(settings, { armed: false });
      if (!store.remove) throw new Error("this credential store cannot forget");
      console.log(
        (await store.remove(site)) ? `forgot ${site}` : `no credential stored for ${site}`,
      );
    });
  creds
    .command("to-passwords <sites...>")
    .description(
      "Put the accounts in Apple Passwords, sorted: address, password and authenticator on one login each; iCloud syncs them to your iPhone, iPad and Macs. Nothing is shown",
    )
    .option(
      "--without-authenticator",
      "also add logins with no authenticator yet (Passwords never adds one to them later)",
    )
    .action(async (siteArgs: string[], o: { withoutAuthenticator?: boolean }) => {
      const { importIntoPasswords, otpauthUri } = await import("./apple-passwords.js");
      const store = credentialsFor(settings);
      const rows = [];
      for (const site of siteArgs.map((a) => accountSite(a))) {
        const cred = await store.get(site);
        if (!cred?.password) {
          console.log(`${site}: no password stored`);
          continue;
        }
        if (!cred.totpSecret && !o.withoutAuthenticator) {
          console.log(`${site}: skipped, no authenticator yet (autobrowse mfa totp ${site})`);
          continue;
        }
        const provider = site.split("@")[0] ?? site;
        const issuer = provider.replace(/^./, (c) => c.toUpperCase());
        const login = resolveLogin(SITE_LOGINS, site);
        rows.push({
          title: `${issuer} (${cred.username})`,
          url: login?.home ?? `https://${provider}.com/`,
          username: cred.username,
          password: cred.password,
          notes: "added by autobrowse",
          ...(cred.totpSecret
            ? { otpauth: otpauthUri(issuer, cred.username, cred.totpSecret) }
            : {}),
        });
        console.log(
          `${site}: password${cred.totpSecret ? " + authenticator" : " only (no authenticator yet)"}`,
        );
      }
      if (!rows.length) return;
      const said = await importIntoPasswords(rows);
      console.log(`Passwords: ${said || "(no summary shown)"}`);
      console.log("an import never overwrites a login already there");
    });
  creds
    .command("to-bitwarden [sites...]")
    .description(
      "Copy the accounts (all when none named) into Bitwarden, the break-glass copy outside AWS: login, password, authenticator, recovery codes; updated in place, nothing shown. Needs `bw` logged in once",
    )
    .action(async (siteArgs: string[]) => {
      const { syncBitwarden } = await import("./bitwarden.js");
      const { otpauthUri } = await import("./apple-passwords.js");
      const store = credentialsFor(settings, { armed: false });
      const master = (await store.get("bitwarden"))?.password;
      if (!master)
        throw new Error("no bitwarden master password stored (`autobrowse signup bitwarden`)");
      const keys = siteArgs.length ? siteArgs.map((a) => accountSite(a)) : await store.list();
      const rows = [];
      for (const key of keys) {
        const cred = await store.get(key);
        // Canaries stay put; the vault's own key never goes inside it.
        if (!cred || cred.canary || key === "bitwarden") continue;
        const provider = key.split("@")[0] ?? key;
        const issuer = provider.replace(/^./, (c) => c.toUpperCase());
        rows.push({
          key,
          url: resolveLogin(SITE_LOGINS, key)?.home ?? cred.url ?? `https://${provider}.com/`,
          username: cred.username,
          ...(cred.password ? { password: cred.password } : {}),
          ...(cred.totpSecret
            ? { otpauth: otpauthUri(issuer, cred.username, cred.totpSecret) }
            : {}),
          notes: [
            cred.roles?.length ? `roles: ${cred.roles.join(", ")}` : "",
            ...Object.entries(cred.details ?? {}).map(([k, v]) => `${k}: ${v}`),
            cred.via ? `signs in via ${cred.via}` : "",
            cred.codesInbox ? `codes to ${cred.codesInbox}` : "",
            cred.passkeys.length ? "passkey: in credvault only" : "",
            cred.recoveryCodes.length ? `recovery codes:\n${cred.recoveryCodes.join("\n")}` : "",
            "synced by autobrowse creds to-bitwarden",
          ]
            .filter(Boolean)
            .join("\n"),
        });
      }
      const r = await syncBitwarden(rows, master);
      console.log(
        `Bitwarden: ${r.created.length} added, ${r.updated.length} updated, ${r.kept.length} unchanged`,
      );
    });
  creds
    .command("list [platform]")
    .description(
      "Every stored account by platform: who it is (username), what it is for (roles: `creds role`), how it signs in; one platform when named",
    )
    .action(async (platform?: string) => {
      const rows = await accountsOn(credentialsFor(settings, { armed: false }), platform);
      console.log(
        rows.length ? formatAccounts(rows) : `no credentials${platform ? ` on ${platform}` : ""}`,
      );
    });
  creds
    .command("role <site> <role> [account]")
    .description(
      "Give an account a role on its site (main, alt, wren): `site@role` then names it. The role leaves the account that had it; `--drop` takes it off",
    )
    .option("--drop", "take the role off whichever account has it")
    .action(
      async (siteArg: string, role: string, account: string | undefined, o: { drop?: boolean }) => {
        const site = platformOf(accountSite(siteArg));
        const store = credentialsFor(settings, { armed: false });
        if (o.drop) {
          const had = await dropRole(store.stored, site, role);
          console.log(
            had ? `${site}@${role} dropped (was ${had})` : `no account on ${site} has ${role}`,
          );
          return;
        }
        const key = await pickAccount(store, site, account);
        const move = await giveRole(store.stored, key, role);
        for (const r of move.renamed)
          console.log(`${r.from} → ${r.to}${moveProfile(r.from, r.to)}`);
        const username = (await store.stored.get(key))?.username ?? key;
        console.log(
          `${site}@${role} is ${username}${move.took.length ? ` (was ${move.took.join(", ")})` : ""}`,
        );
      },
    );
  creds
    .command("canary <name>")
    .description(
      "Store a tripwire credential under a name a thief would reach for (stripe, bank); any read of it is an alarm in the ledger",
    )
    .requiredOption(
      "--username <u>",
      "what it looks like: an address a thief expects (billing@<your domain>)",
    )
    .action(async (name: string, o: { username: string }) => {
      const { canaryCredential } = await import("credvault");
      await credentialsFor(settings, { armed: false }).put(name, canaryCredential(o.username));
      console.log(
        `canary ${name} armed: nothing legitimate reads it; \`creds audit\` shows a read`,
      );
    });

  creds
    .command("audit")
    .description(
      "Where secrets went: every fill of a password or placed secret, allowed or refused (never the value)",
    )
    .option("--last <n>", "how many lines", "50")
    .action(async (o: { last: string }) => {
      const { auditFor } = await import("./services.js");
      const uses = await auditFor(settings).recent(Number(o.last));
      if (!uses.length) console.log("no secret uses recorded yet");
      for (const u of uses) {
        console.log(
          `${u.at}\t${u.allowed ? "ok     " : "REFUSED"}\t${u.credential}.${u.field}\t${u.url}\t${u.by}`,
        );
      }
    });

  program
    .command("ledger")
    .description(
      "Check the hash chains of the ledgers (secret uses, spend decisions, agent steps): an edited, dropped or moved row shows; rows cut off the end do not",
    )
    .argument("<verb>", "verify")
    .action(async (verb: string) => {
      if (verb !== "verify") throw new Error(`ledger: unknown verb ${verb}; verify`);
      const { ledgerPath } = await import("./services.js");
      const { verifyChain } = await import("credvault");
      let bad = 0;
      for (const name of ["audit", "spend", "steps"] as const) {
        const v = await verifyChain(ledgerPath(settings, name));
        if (!v.ok) bad++;
        console.log(
          `${name.padEnd(6)} ${v.rows} rows${v.unchained ? ` (${v.unchained} from before chaining)` : ""}  ${v.ok ? "chain intact" : `BROKEN: ${v.breaks} break${v.breaks === 1 ? "" : "s"}, the first at row ${v.brokenAt}; it holds from row ${v.soundFrom} on`}`,
        );
      }
      if (bad) process.exitCode = 1;
    });

  group(program, "stats")
    .command("steps")
    .description(
      "The agent step ledger: every step of every session (UI, `agent`, repair) with its model spend and time; never a page or a value",
    )
    .option("--last <n>", "how many lines", "50")
    .option("--session <id>", "one session only")
    .action(async (o: { last: string; session?: string }) => {
      const { stepLedgerFor } = await import("./services.js");
      const rows = (await stepLedgerFor(settings).recent(Number(o.last))).filter(
        (r) => !o.session || r.session === o.session,
      );
      if (!rows.length) console.log("no agent steps recorded yet");
      for (const r of rows) {
        console.log(
          `${r.at}\t${r.session}\t${r.site}\t${String(r.n).padStart(2)}\t${r.ok ? "ok    " : "failed"}\t${r.cmd.padEnd(8)}\t${r.inputTokens}+${r.outputTokens} tok\t${r.ms} ms\t${r.host}${r.error ? `\t${r.error}` : ""}`,
        );
      }
    });

  program
    .command("spend")
    .description("Every payment-gate decision: auto, person, denied, over the cap (SPEND_* policy)")
    .option("--last <n>", "how many lines", "50")
    .option(
      "--grant <site>",
      "a yes given ahead: a site, its paying domain (posthog.com) or * for every site; its payment asks go through without a text until it lapses",
    )
    .option("--hours <n>", "how long the grant lasts", "2")
    .option("--max <amount>", "per purchase; an ask with no amount on it still texts you")
    .option("--note <words>", "who said so (kept in the ledger)")
    .option("--revoke <site>", "end the site's grants now")
    .action(
      async (o: {
        last: string;
        grant?: string;
        hours: string;
        max?: string;
        note?: string;
        revoke?: string;
      }) => {
        const { spendGrantsFor, spendLedgerFor, spendPolicyFor } = await import("./services.js");
        const { amountLine } = await import("../gates/spend.js");
        const grants = spendGrantsFor(settings);
        if (o.revoke) {
          console.log(`revoked ${await grants.revoke(o.revoke)} grant(s) on ${o.revoke}`);
          return;
        }
        if (o.grant) {
          if (!o.note) throw new Error("--grant needs --note: who said so");
          const at = new Date();
          const hours = Number(o.hours);
          if (!(hours > 0)) throw new Error("--hours must be a positive number");
          const until = new Date(at.getTime() + hours * 3_600_000).toISOString();
          const max = o.max === undefined ? null : Number(o.max);
          // A NaN would be saved as null, which grants any amount.
          if (max !== null && !(Number.isFinite(max) && max > 0))
            throw new Error(`--max: want a number above 0, like 50 (got "${o.max}")`);
          await grants.add({ site: o.grant, max, until, note: o.note, at: at.toISOString() });
          await spendLedgerFor(settings).record({
            at: at.toISOString(),
            site: o.grant,
            url: "",
            what: `grant until ${until}${max === null ? "" : ` up to ${max}`}: ${o.note}`,
            amount: null,
            decided: "granted",
            allowed: true,
          });
          console.log(
            `granted ${o.grant} until ${until}${max === null ? "" : `, up to ${max} a purchase`}`,
          );
          return;
        }
        const p = spendPolicyFor(settings);
        console.log(
          `policy: allow=${p.allow.join(",") || "-"} auto-yes-under=${p.autoYesUnder} daily-cap=${p.dailyCap} hard-cap=${p.hardCap ?? "-"}`,
        );
        for (const g of grants.list(new Date()))
          console.log(
            `grant: ${g.site} until ${g.until}${g.max === null ? "" : ` up to ${g.max}`} (${g.note})`,
          );
        const rows = await spendLedgerFor(settings).recent(Number(o.last));
        if (!rows.length) console.log("no gate decisions recorded yet");
        for (const r of rows) {
          console.log(
            `${r.at}\t${r.allowed ? "yes" : "no "}\t${r.decided}\t${r.site}\t${r.amount ? amountLine(r.amount) : "?"}\t${r.what}`,
          );
        }
      },
    );

  /** Open the site's home in its profile: a wall there is the sign-in; "signed in" when the home shows signed in. */
  const checkLogin = async (
    siteArg: string,
    headedRun: boolean,
    pastHold = false,
  ): Promise<string> => {
    const site = accountSite(siteArg);
    const login = await loginOrVia(settings, site);
    const opts = await browserFor(settings, site, headedRun ? headed : undefined);
    const credName = login.credential ?? site;
    const cred = await credentialsFor(settings).get(credName);
    if (!cred && !headedRun)
      throw new Error(
        `no credential for ${site}: \`autobrowse creds set ${credName}\`, or --headed to log in by hand`,
      );
    const runner = flowRunner(opts, {
      login: loginFor(
        settings,
        gmailFor(settings),
        undefined,
        pastHold ? { pastHold: credName } : {},
      ),
      captcha: captchaFor(settings),
      learnedScreens: screensFor(settings),
    });
    const check = defineFlow<undefined, string>({
      site,
      name: "login",
      async run(fp: FlowPage) {
        if (!login.home) fp.human(`no home page known for ${site}: creds via ${site} ... --url`);
        await fp.open(login.home); // a wall here triggers the sign-in
        // A single-page app draws its sign-in form after load: judge the page it settles on.
        await fp.page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
        if (await login.loggedIn(fp)) return "signed in";
        // a sign-in reached by script redirects after the open settled (outlook.office.com →
        // Microsoft → adfs.uwaterloo.ca): the wall is here now, so sign in where it stands
        if (!headedRun && (await looksLikeWall(fp.page)) && (await fp.signIn()) === "signed-in") {
          await fp.page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
          if (await login.loggedIn(fp)) return "signed in";
        }
        if (!headedRun) fp.human("not signed in after opening the home page");
        console.log("log in, then close the browser window");
        await new Promise<void>((resolve) => fp.page.context().on("close", () => resolve()));
        return "closed";
      },
    });
    return runLeg(runner, check, undefined);
  };

  program
    .command("auth")
    .description("Sign-in state, read from disk")
    .command("status [site]")
    .description(
      "Each Chrome profile's sign-in from its cookie DB, no browser opened: signed_in, signed_out, maybe, unknown",
    )
    .option("--json", "the rows as JSON")
    .action(async (site: string | undefined, o: { json?: boolean }) => {
      const { sessionStatuses } = await import("../auth/session-status.js");
      const rows = sessionStatuses(
        expandHome(settings.profilesDir),
        (s) => SITE_LOGINS.find((l) => l.site === s)?.home,
        site ? { site } : {},
      );
      if (o.json) return console.log(JSON.stringify(rows, null, 2));
      const paint = (st: string) =>
        st === "signed_in" ? good(st) : st === "signed_out" ? bad(st) : dim(st);
      for (const line of columns(
        rows.map((r) => [
          accent(r.profile),
          paint(r.state),
          dim(
            r.expires === undefined
              ? ""
              : r.expires === null
                ? "until the browser closes"
                : `until ${r.expires.slice(0, 10)}`,
          ),
          dim(r.touched ? `used ${r.touched.slice(0, 10)}` : ""),
        ]),
      ))
        console.log(line);
      if (site && rows.every((r) => r.state === "signed_out")) process.exitCode = 1;
    });

  program
    .command("login [site]")
    .description(
      `Sign in to a site with the stored credential (headless). With --headed and no credential, a person logs in and closes the window. Sites: ${knownSites()}, or any site stored with \`creds via\``,
    )
    .option("--headed", "show the browser")
    .option(
      "--all",
      "every stored account, one after another: the daily check that keeps sessions warm and meets a changed page on a quiet run, not mid-task",
    )
    .option(
      "--past-hold",
      "one try past a hold left by a failed sign-in (our code, now fixed); logged as override past-hold. An account that pushes to a phone gets a push",
    )
    .action(
      async (
        siteArg: string | undefined,
        o: { headed?: boolean; all?: boolean; pastHold?: boolean },
      ) => {
        if (o.all && o.pastHold) throw new Error("--past-hold takes one account, never --all");
        if (!o.all) {
          if (!siteArg) throw new Error("login <site>, or login --all");
          console.log(await checkLogin(siteArg, o.headed === true, o.pastHold === true));
          return;
        }
        const store = credentialsFor(settings);
        let failed = 0;
        for (const name of await store.list()) {
          const cred = await store.get(name).catch(() => null);
          if (!cred || cred.canary) continue;
          const got = await checkLogin(name, false).catch((err: unknown) => {
            failed += 1;
            return `FAILED: ${err instanceof Error ? err.message : String(err)}`;
          });
          console.log(`${name}: ${got}`);
        }
        if (failed) process.exitCode = 1;
      },
    );

  group(program, "workspace")
    .command("logo <file>")
    .description("Set the Google Workspace logo (admin console; 320×132 PNG under 30 KB)")
    .option("--headed", "show the browser")
    .action(async (file: string, o: { headed?: boolean }) => {
      const { googleWorkspaceLogo } = await import("../browser/flows/google-workspace-logo.js");
      const runner = flowRunner(browserOptions(settings, o.headed ? headed : undefined), {
        login: loginFor(settings, gmailFor(settings)),
        captcha: captchaFor(settings),
      });
      console.log(await runLeg(runner, googleWorkspaceLogo, { file: resolve(file) }));
    });

  group(program, "google")
    .command("photo <file>")
    .description(
      "Set a Google account's profile picture (the round one beside its name in Gmail); a GIF stays animated",
    )
    .option(
      "--as <account>",
      "whose picture: an address (will@a.com) or a profile (google@wren)",
      "google",
    )
    .option("--headed", "show the browser")
    .action(async (file: string, o: { as: string; headed?: boolean }) => {
      const { googleProfilePhoto } = await import("../browser/flows/google-profile-photo.js");
      const runner = flowRunner(browserOptions(settings, o.headed ? headed : undefined), {
        login: loginFor(settings, gmailFor(settings)),
        captcha: captchaFor(settings),
      });
      console.log(
        await runLeg(
          runner,
          { ...googleProfilePhoto, site: accountSite(o.as) },
          { file: resolve(file) },
        ),
      );
    });

  group(program, "mfa")
    .command("passkey <site>")
    .description(
      "Create a passkey on the site with our own authenticator and keep it; sign-ins then need no password or code",
    )
    .option("--headed", "show the browser")
    .action(async (siteArg: string, o: { headed?: boolean }) => {
      const site = accountSite(siteArg);
      const login = loginNamed(site);
      const runner = flowRunner(browserOptions(settings, o.headed ? headed : undefined), {
        login: loginFor(settings, gmailFor(settings)),
        captcha: captchaFor(settings),
      });
      console.log(await runner.run(enrollPasskeyFlow(login, credentialsFor(settings)), undefined));
    });

  group(program, "mfa")
    .command("codes <site>")
    .description(
      "Read the account's recovery codes off the site's recovery page and seal them with the credential; prints only how many",
    )
    .option("--headed", "show the browser")
    .action(async (siteArg: string, o: { headed?: boolean }) => {
      const site = accountSite(siteArg);
      const login = loginNamed(site);
      const runner = flowRunner(browserOptions(settings, o.headed ? headed : undefined), {
        login: loginFor(settings, gmailFor(settings)),
        captcha: captchaFor(settings),
      });
      console.log(
        await runner.run(sealRecoveryCodesFlow(login, credentialsFor(settings)), undefined),
      );
    });

  group(program, "mfa")
    .command("totp <sites...>")
    .description(
      "Turn on an authenticator for the site ourselves: read the seed off its setup page, store it sealed, confirm with a generated code",
    )
    .option("--url <url>", "the two-factor setup page, when the site's walk is not known")
    .option("--headed", "show the browser")
    .action(async (siteArgs: string[], o: { url?: string; headed?: boolean }) => {
      const runner = flowRunner(browserOptions(settings, o.headed ? headed : undefined), {
        login: loginFor(settings, gmailFor(settings)),
        captcha: captchaFor(settings),
      });
      // One account at a time; one failing does not stop the rest.
      for (const site of siteArgs.map((a) => accountSite(a))) {
        const login = resolveLogin(SITE_LOGINS, site) ?? { site };
        const got = await runner
          .run(enrollTotpFlow(login, credentialsFor(settings), o.url), undefined)
          .then(String)
          .catch((err: unknown) => `failed: ${err instanceof Error ? err.message : String(err)}`);
        console.log(siteArgs.length > 1 ? `${site}: ${got}` : got);
      }
    });
}
