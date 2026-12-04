/** Signing in: walks and their secrets, watchers, the paired phone, one-time codes, logins, Linq, the runner's pace. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import { type Message, type MessageReader, typedInFile } from "../auth/codes.js";
import { identitySchema } from "../auth/identities.js";
import { type InboxRoute, inboxRoute, parseForwards, webLogin } from "../auth/inbox-route.js";
import {
  type CodeSource,
  codeSources,
  fileSignInHolds,
  fileSignInLog,
  type LoginProvider,
  loginProvider,
  messageSource,
  SITE_LOGINS,
  totpSource,
} from "../auth/index.js";
import type { SignInHealAsk } from "../auth/login.js";
import { loginSecrets, type SecretValues } from "../auth/signup.js";
import type { BrowserFlow, FlowRunner } from "../browser/flow.js";
import { FILM_PACE, HUMAN_PACE, type Pace } from "../browser/human/index.js";
import { Watchers } from "../browser/watchers.js";
import { channels } from "../channels/index.js";
import { HttpError, httpClient } from "../clients/http.js";
import { type LinqClient, linqClient } from "../clients/linq.js";
import { twilioReader } from "../clients/twilio.js";
import type { SecretSink } from "../deps/sink.js";
import {
  openFullDiskAccessPane,
  type PhoneOptions,
  phoneReader,
  phoneStatus,
} from "../devices/phone.js";
import { expandHome } from "../google/auth.js";
import type { GmailUserClient } from "../google/gmail.js";
import type { Profile } from "../money/profile.js";
import { isDefaultOwner } from "../owner.js";
import { loadCalls, saveCalls } from "../walks/calls.js";
import { type WalkDeps, type WalkInput, type WalkOutput, walkFlow } from "../walks/flow.js";
import { healSignIn, llmHealWriter } from "../walks/login-heal.js";
import { loadWalk, saveWalk, type WalkSpec } from "../walks/spec.js";
import type { Settings } from "./config.js";
import { llmFor } from "./services-browser.js";
import { sinkFor } from "./services-keys.js";
import { profilesForPlace } from "./services-money.js";
import { channelsFor, gmailFor } from "./services-reach.js";
import { auditFor, credentialsFor, stateDirFor, walksDirFor } from "./services-state.js";
import type { DeviceLink } from "./setup.js";

/**
 * Tab watchers on this worker's browser (`browser/watchers.ts`): leases kept in `watchers.json`,
 * a rise sent to the Restate ingress. Null without a park, or without the ingress token on Cloud.
 */
export function watchersFor(settings: Settings, runner: FlowRunner, log: Logger): Watchers | null {
  if (!runner.tab) return null;
  const http = httpClient();
  const base = settings.restateIngressUrl.replace(/\/$/, "");
  return new Watchers({
    runner,
    file: join(stateDirFor(settings), "watchers.json"),
    log: (msg, extra) => log.info(extra ?? {}, msg),
    send: async (path, body, key) => {
      const r = await http.json(`${base}${path}`, {
        method: "POST",
        body,
        headers: {
          "idempotency-key": key,
          ...(settings.restateAuthToken
            ? { authorization: `Bearer ${settings.restateAuthToken}` }
            : {}),
        },
      });
      if (!r.ok) throw new HttpError("POST", `${base}${path}`, r.status, "watch sink");
    },
  });
}

/** Placed secrets a walk asks for: its sites' stored logins, codes from their inboxes; a bare `password` is the walk's own site's. */
function walkSecrets(settings: Settings, spec: WalkSpec): SecretValues {
  const sites = [
    ...new Set([
      spec.site,
      ...spec.secrets.flatMap((s) =>
        s.key.includes(".") ? [s.key.slice(0, s.key.lastIndexOf("."))] : [],
      ),
    ]),
  ];
  const own = loginSecrets(
    credentialsFor(settings),
    sites,
    {},
    {
      codes: { source: codesFor(settings, gmailFor(settings)), since: new Date() },
      phone: ourPhone(settings),
    },
  );
  const bare: Record<string, string> = {
    email: "username",
    username: "username",
    password: "password",
    code: "code",
  };
  return (name) => {
    const field = bare[name];
    return own.secrets(name.includes(".") || !field ? name : `${spec.site}.${field}`);
  };
}

/**
 * A walk by its catalog name, `<site>/walk-<name>`, with the owner's logins
 * and sink; null when there is none. Profile values come from `o.profile`
 * (else the only profile), on the Mac only; `o.ask` answers a field with no
 * value and no default.
 */
export function walkFor(
  settings: Settings,
  flowName: string,
  sink: SecretSink = sinkFor(settings),
  o: { profile?: string; ask?: WalkDeps["ask"] } = {},
): BrowserFlow<WalkInput, WalkOutput> | null {
  const m = /^([a-z0-9][a-z0-9._-]*)(@[\w-]+)?\/walk-([a-z][a-z0-9-]*)$/i.exec(flowName);
  if (!m) return null;
  const dir = walksDirFor(settings);
  const spec = loadWalk(dir, m[1] as string, m[3] as string);
  if (!spec) return null;
  // Legs per profile: one may carry its account's ids.
  const callsDir = join(stateDirFor(settings), "walk-calls");
  const profile = `${m[1]}${m[2] ?? ""}`;
  const profiles = profilesForPlace(settings);
  let who: Promise<Profile | null> | null = null;
  return walkFlow(spec, {
    secrets: walkSecrets(settings, spec),
    sink,
    load: (site, name) => loadWalk(dir, site, name),
    ...(profiles
      ? {
          profile: async (field) => {
            who ??= profiles(o.profile ?? null);
            const p = await who;
            if (!p && o.profile)
              throw new Error(`no profile ${o.profile}: autobrowse profile list`);
            const { profileField } = await import("../money/profile.js");
            return p ? profileField(p, field) : null;
          },
        }
      : {}),
    ...(o.ask ? { ask: o.ask } : {}),
    // A page that changed under a records op: the configured model re-writes it on that page.
    rewrite: async (fp, op) => {
      const llm = llmFor(settings);
      if (!llm) return null;
      const { writeRecords } = await import("../agent/records.js");
      const w = await writeRecords({ fp, llm, ...op });
      return "error" in w ? null : w;
    },
    save: (s) => saveWalk(dir, s),
    calls: {
      load: () => loadCalls(callsDir, profile, spec.name),
      save: (c) => saveCalls(callsDir, profile, spec.name, c),
    },
    archive: (as, html) =>
      writeFileSync(recordsFile(settings, spec.site, spec.name, as, "html"), html, {
        mode: 0o600,
      }),
    ai: async (op, prompt) => {
      const cheap = settings.cohereApiKey ? "cohere" : "claude-code";
      const llm = llmFor(
        op.model === "cheap" ? { ...settings, llmProvider: cheap, llmModel: undefined } : settings,
      );
      if (!llm) throw new Error(`${op.goal}: no ${op.model} model is configured`);
      const reply = await llm.complete({
        system: "Do the instruction with the data given. Answer plainly and briefly; never invent.",
        prompt,
        maxTokens: op.maxTokens,
        purpose: "walk-ai",
      });
      return reply.text.trim();
    },
  });
}

/** Where a walk's records land: `<artifacts>/records/<site>-<walk>-<as>-<time>.<ext>`. */
export function recordsFile(
  settings: Settings,
  site: string,
  walk: string,
  as: string,
  ext: "jsonl" | "html",
): string {
  const dir = join(expandHome(settings.artifactsDir), "records");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = new Date().toISOString().replace(/[:.]/g, "-");
  return join(dir, `${site.replace(/@.*/, "")}-${walk}-${as}-${at}.${ext}`);
}

/** The paired phone, when one is configured: reader, notifier and channel share these options. */
export function phoneFor(settings: Settings): PhoneOptions | null {
  if (!settings.phoneNumber) return null;
  return {
    number: settings.phoneNumber,
    ...(settings.phoneMessagesDb ? { dbPath: settings.phoneMessagesDb } : {}),
  };
}

/** What `setup` checks and guides: the phone link when a number is configured. */
export function devicesFor(settings: Settings): DeviceLink[] {
  const phone = phoneFor(settings);
  if (!phone) return [];
  return [
    {
      name: `phone ${phone.number}`,
      async check() {
        const st = await phoneStatus(phone.dbPath);
        return { ok: st.read && st.send, fix: st.fix };
      },
      guide: async () => {
        if (!(await phoneStatus(phone.dbPath)).read) await openFullDiskAccessPane();
      },
    },
  ];
}

/** Where each address's mail is read: its own token, the Workspace, or `MAIL_FORWARDS` (designs/2026-12-04-email-codes.md). */
export function inboxRouteFor(
  settings: Settings,
  env: (name: string) => string | undefined = (n) => process.env[n],
): (address: string) => InboxRoute | null {
  const o = {
    env,
    workspaceDomain: settings.googleWorkspaceDomain ?? null,
    forwards: parseForwards(settings.mailForwards),
    web: webInboxes(settings.accountsFile),
  };
  return (address) => inboxRoute(address, o);
}

/** accounts.json: address → the login of its signed-in mailbox, for each `inbox: "web"` account. */
export function webInboxes(accountsFile: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!accountsFile) return out;
  const file = expandHome(accountsFile);
  if (!existsSync(file)) return out;
  const all = z.array(identitySchema).parse(JSON.parse(readFileSync(file, "utf8")));
  for (const id of all)
    if (id.inbox === "web" && id.profile) out.set(id.address.toLowerCase(), id.profile);
  return out;
}

/** The web list a read last saw, shared by every process: a caller the profile turns away reads it. */
export const WEB_LIST_FRESH_MS = 20_000;
interface WebList {
  at: number;
  messages: Array<Omit<Message, "at"> & { at: string }>;
}

/**
 * Reads a `web:<login>` route in that login's signed-in mailbox (`outlookInbox`); every other
 * inbox through Gmail. One runner per process: the profile's browser stays parked between polls.
 * Each read writes the list to `web-inbox/<login>.json`; a process the profile turns away (another
 * holds it) reads that file while it is under 20 s old, else throws so the route's forward answers.
 */
export function routedMailReader(
  settings: Settings,
  gmail: GmailUserClient,
  http = httpClient(),
): MessageReader {
  let runner: Promise<FlowRunner> | null = null;
  const dir = join(dirname(expandHome(settings.credentialsFile)), "web-inbox");
  const fileOf = (login: string) => join(dir, `${login.replace(/[^\w@.-]/g, "_")}.json`);
  const after = (rows: Message[], since: Date) => rows.filter((m) => m.at >= since);
  const fromFile = (login: string): Message[] | null => {
    try {
      const got = JSON.parse(readFileSync(fileOf(login), "utf8")) as WebList;
      if (Date.now() - got.at > WEB_LIST_FRESH_MS) return null;
      return got.messages.map((m) => ({ ...m, at: new Date(m.at) }));
    } catch {
      return null;
    }
  };
  const web = async (login: string): Promise<Message[]> => {
    const [{ flowRunner }, { browserFor, captchaFor }, { outlookInbox }, { profileBusyOf }] =
      await Promise.all([
        import("../browser/flow.js"),
        import("./services-browser.js"),
        import("../browser/flows/outlook-inbox.js"),
        import("../browser/browsers.js"),
      ]);
    runner ??= browserFor(settings, login).then((opts) =>
      flowRunner(opts, { login: loginFor(settings, gmail, http), captcha: captchaFor(settings) }),
    );
    try {
      const { messages } = await (await runner).run({ ...outlookInbox, site: login }, { login });
      const rows = messages.map(({ from, subject, text, at }) => ({ from, subject, text, at }));
      mkdirSync(dir, { recursive: true });
      const tmp = `${fileOf(login)}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ at: Date.now(), messages: rows }), { mode: 0o600 });
      renameSync(tmp, fileOf(login));
      return rows;
    } catch (err) {
      const seen = profileBusyOf(err) ? fromFile(login) : null;
      if (seen) return seen;
      throw err;
    }
  };
  let last: { login: string; at: number; read: Promise<Message[]> } | null = null;
  return {
    async recent(inbox, since, o) {
      const login = webLogin(inbox);
      if (!login) return gmail.recent(inbox, since, o);
      // asks in the same 2 s share one read
      if (!last || last.login !== login || Date.now() - last.at > 2_000) {
        const read = web(login);
        last = { login, at: Date.now(), read };
        read.catch(() => undefined);
      }
      return after(await last.read, since);
    },
  };
}

/**
 * Every way a code reaches us: TOTP from the stored seed, email through
 * Gmail (each address by its route), SMS from the paired phone and/or Linq
 * and/or Twilio (all first class; the phone is asked first).
 */
export function codesFor(
  settings: Settings,
  gmail: GmailUserClient,
  http = httpClient(),
): CodeSource {
  const sources = [
    totpSource(),
    messageSource({
      kind: "email",
      reader: routedMailReader(settings, gmail, http),
      route: inboxRouteFor(settings),
      // every process on this Mac: one session never types the code another already did
      typed: typedInFile(join(dirname(expandHome(settings.credentialsFile)), "codes-typed.json")),
      ...(settings.codesInbox ? { inbox: settings.codesInbox } : {}),
    }),
  ];
  const phone = phoneFor(settings);
  if (phone)
    sources.push(messageSource({ kind: "sms", inbox: phone.number, reader: phoneReader(phone) }));
  // The operator's lines (Linq, Twilio) carry only the operator's codes.
  const operators = isDefaultOwner(settings.owner);
  const linq = operators ? linqFor(settings, http) : null;
  if (linq)
    sources.push(messageSource({ kind: "sms", inbox: linq.to, reader: linq.client.reader() }));
  if (operators && settings.twilioAccountSid && settings.twilioAuthToken && settings.twilioNumber)
    sources.push(
      messageSource({
        kind: "sms",
        inbox: settings.twilioNumber,
        reader: twilioReader({
          accountSid: settings.twilioAccountSid,
          authToken: settings.twilioAuthToken,
          http,
        }),
      }),
    );
  return codeSources(...sources);
}

/** The number a site may text us on: the paired phone, else Linq, else Twilio; an owner's own phone only. */
export function ourPhone(settings: Settings, http = httpClient()): string | null {
  const own = phoneFor(settings)?.number ?? null;
  if (!isDefaultOwner(settings.owner)) return own;
  return own ?? linqFor(settings, http)?.to ?? settings.twilioNumber ?? null;
}

/**
 * Sign-in for every known site: codes from `codesFor`, device prompts by
 * a note over every channel that reaches a person (phone, email).
 */
export function loginFor(
  settings: Settings,
  gmail: GmailUserClient,
  http = httpClient(),
  once: { pastHold?: string } = {},
): LoginProvider {
  const people = channelsFor(settings, gmail, http).filter((c) => c.note);
  const all = channels(people);
  const notify = people.length && all.note ? all.note.bind(all) : undefined;
  // a walk sign-in lost on a new page: the model writes a trial screen, once per site per day
  const llm = llmFor(settings);
  const heal = llm
    ? async (ask: SignInHealAsk) => {
        const r = await healSignIn(llmHealWriter(llm), ask);
        if (r.status === "added")
          await notify?.(`${ask.spec.site}: sign-in heal added trial screen ${r.screen}`);
        else if (r.status === "stopped") await notify?.(`${ask.spec.site}: ${r.why}`);
        else if (r.status !== "skipped")
          console.warn(`${ask.spec.site}: heal ${r.status}: ${r.why}`);
      }
    : null;
  return loginProvider(SITE_LOGINS, {
    credentials: credentialsFor(settings, {
      by: "login",
      ...(notify ? { notify: (title: string, body: string) => notify(`${title}\n${body}`) } : {}),
    }),
    codes: codesFor(settings, gmail, http),
    audit: auditFor(settings),
    holds: fileSignInHolds(expandHome(settings.signInHoldsFile)),
    tries: fileSignInLog(
      join(dirname(expandHome(settings.signInHoldsFile)), "sign-in-tries.jsonl"),
    ),
    shots: join(expandHome(settings.artifactsDir), "sign-in-misread"),
    ...(heal ? { heal } : {}),
    ...(notify ? { notify } : {}),
    ...(once.pastHold ? { pastHold: once.pastHold } : {}),
  });
}

/** Linq when the key and our number are set; the operator's number falls back to the paired phone's (never an owner's). */
export function linqFor(
  settings: Settings,
  http = httpClient(),
): { client: LinqClient; to: string } | null {
  const to = settings.linqTo ?? (isDefaultOwner(settings.owner) ? settings.phoneNumber : undefined);
  if (!settings.linqApiKey || !settings.linqNumber || !to) return null;
  return {
    client: linqClient({ apiKey: settings.linqApiKey, from: settings.linqNumber, http }),
    to,
  };
}

/** Whether flow runs draw the overlay: a flag first, then the setting; auto is on for a watched run. */
export function overlayOn(
  settings: Settings,
  o: { headless?: boolean; overlay?: boolean } = {},
): boolean {
  if (o.overlay !== undefined) return o.overlay;
  if (settings.overlay !== "auto") return settings.overlay === "on";
  // A film stays clean: its json carries each step, drawn on in the edit.
  return o.headless === false && !settings.film;
}

/** The runner's pace from settings; `fast` means no delays at all. */
export function paceFor(settings: Settings): Pace | null {
  // A film is watched: a demo's pace, whatever PACE says.
  if (settings.film) return FILM_PACE;
  if (settings.pace === "fast") return null;
  return settings.showPointer ? { ...HUMAN_PACE, showPointer: true } : HUMAN_PACE;
}
