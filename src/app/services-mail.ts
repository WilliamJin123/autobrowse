/** The mail module (src/mail) wired from settings: accounts.json lists, Gmail tokens, the Outlook browser. */
import { dirname, join } from "node:path";
import { type Message, type TypedCodes, typedInFile } from "../auth/codes.js";
import { identitiesNow } from "../auth/identities.js";
import type { FlowRunner } from "../browser/flow.js";
import { httpClient } from "../clients/http.js";
import { expandHome } from "../google/auth.js";
import type { GmailUserClient } from "../google/gmail.js";
import { type Mailbox, mailbox } from "../mail/mailbox.js";
import { mailSpecs } from "../mail/registry.js";
import type { MailSpec } from "../mail/source.js";
import { keepState, outlookReader } from "../mail/sources/outlook-web.js";
import type { Settings } from "./config.js";
import { gmailFor } from "./services-reach.js";

/** Each address's `mail` list from accounts.json (or AUTOBROWSE_ACCOUNTS), else its default. */
export function mailSpecsFor(
  settings: Settings,
  env: (name: string) => string | undefined = (n) => process.env[n],
): (address: string) => MailSpec[] {
  const o = { env, workspaceDomain: settings.googleWorkspaceDomain ?? null };
  return (address) =>
    mailSpecs(address, identitiesNow(settings.accountsFile, settings.accounts), o);
}

/** One per process: the profile's browser stays between polls (WA-1583). */
let outlook: ((profile: string, since: Date) => Promise<Message[]>) | null = null;
const runners = new Map<string, Promise<FlowRunner>>();
function outlookFor(settings: Settings, gmail: GmailUserClient, http = httpClient()) {
  const dir = join(dirname(expandHome(settings.credentialsFile)), "web-inbox");
  outlook ??= outlookReader({
    dir,
    // two launches at once: the loser gets Chrome's own lock error, not ProfileBusy
    busy: async (err) =>
      /ProcessSingleton/.test(String(err)) ||
      (await import("../browser/browsers.js")).profileBusyOf(err) !== null,
    async run(profile, state) {
      const [{ flowRunner }, { browserFor, captchaFor }, { outlookInbox }, { loginFor }] =
        await Promise.all([
          import("../browser/flow.js"),
          import("./services-browser.js"),
          import("../browser/flows/outlook-inbox.js"),
          import("./services-signin.js"),
        ]);
      const make = () =>
        browserFor(settings, profile).then(({ signIns, ...opts }) =>
          flowRunner(
            {
              ...opts,
              // an ok read keeps the sign-in for a read while the profile is busy; the throwaway
              // run skips authbridge (its state is the profile's, already saved)
              signIns: {
                afterRun: async (key, context, signedIn) => {
                  if (!state) await signIns?.afterRun(key, context, signedIn);
                  keepState(dir, profile, await context.storageState());
                },
              },
              ...(state ? { scratch: state } : {}),
            },
            { login: loginFor(settings, gmail, http), captcha: captchaFor(settings) },
          ),
        );
      // the throwaway run is one-off: its own runner, its own pool
      let runner = state ? make() : runners.get(profile);
      if (!runner) {
        runner = make();
        runners.set(profile, runner);
      }
      const { messages } = await (await runner).run(
        { ...outlookInbox, site: profile },
        { login: profile },
      );
      return messages;
    },
  });
  return outlook;
}

let local: Mailbox | null = null;
/** For a library caller with no settings in hand: this install's, booted once (`.env` from cwd up). */
export async function localMailbox(): Promise<Mailbox> {
  if (local) return local;
  const [{ boot }, { loadDataLogins }] = await Promise.all([
    import("./owner.js"),
    import("./services-logins.js"),
  ]);
  const { settings } = boot();
  loadDataLogins(settings);
  local = mailboxFor(settings);
  return local;
}

/** The mailbox for this install: every code, link and mail read goes through it. */
export function mailboxFor(
  settings: Settings,
  gmail: GmailUserClient = gmailFor(settings),
  http = httpClient(),
): Mailbox {
  return mailbox({
    specs: mailSpecsFor(settings),
    context: (address) => ({
      address,
      gmail,
      outlook: (profile, since) => outlookFor(settings, gmail, http)(profile, since),
    }),
    spent: typedCodesFor(settings),
  });
}

/** Codes typed already, mailed or texted, for every process on this Mac: one session never types the code another did. */
export function typedCodesFor(settings: Settings): TypedCodes {
  return typedInFile(join(dirname(expandHome(settings.credentialsFile)), "codes-typed.json"));
}
